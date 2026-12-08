/* Painel de operação — 01BETS.
 *
 * Lê a mesma configuração do painel principal (localStorage bi01.cfg.v1):
 * token da API e endereço do intermediário. Nada é guardado em outro lugar.
 *
 * O carregamento é em duas camadas, por causa do limite de chamadas da API:
 *   leve   — 1 consulta ao resumo financeiro, de minuto em minuto
 *   pesado — bilhetes e seleções do período, ao abrir e quando pedido
 */
'use strict';

const LS = 'bi01.cfg.v1';
const DEF_BASE = 'https://01bets.site/api/analytics/v1';
const DEF_PROXY = 'https://bi-casa-proxy.gestaopriscilapsa.workers.dev';
const PG = 1000;
const LIQUIDADOS = ['WON', 'LOST', 'CASHED_OUT'];
const INTERVALO_LEVE = 60000;      // 1 min
const LIMITE_ATRASO = 150000;      // 2,5 min sem sucesso = dados atrasados

const cfg = { token: '', base: DEF_BASE, proxy: DEF_PROXY };
try {
  const raw = localStorage.getItem(LS);
  if (raw) Object.assign(cfg, JSON.parse(raw));
} catch (e) { /* armazenamento bloqueado */ }
if (!cfg.base) cfg.base = DEF_BASE;
if (!cfg.proxy) cfg.proxy = DEF_PROXY;

/* ------------------------------------------------------------ utilidades */
const $ = s => document.querySelector(s);
const el = (t, a, k) => {
  const n = document.createElement(t);
  if (a) for (const x in a) {
    if (x === 'class') n.className = a[x];
    else if (x === 'html') n.innerHTML = a[x];
    else if (x.startsWith('on')) n.addEventListener(x.slice(2), a[x]);
    else if (a[x] != null) n.setAttribute(x, a[x]);
  }
  if (k != null) (Array.isArray(k) ? k : [k]).forEach(c => {
    if (c == null) return;
    n.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  });
  return n;
};
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, m =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));

let MOEDA = 'BRL';
const dinheiro = v => (v == null || isNaN(Number(v))) ? '—'
  : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: MOEDA, maximumFractionDigits: 2 });
const dinCurto = v => {
  const n = Number(v) || 0, s = n < 0 ? '-' : '', a = Math.abs(n);
  if (a >= 1e6) return s + 'R$ ' + (a / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi';
  if (a >= 1e3) return s + 'R$ ' + (a / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil';
  return dinheiro(n);
};
const inteiro = v => (v == null || isNaN(Number(v))) ? '—' : Number(v).toLocaleString('pt-BR');
const porcento = v => v == null ? 'Sem dados'
  : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
const hora = d => d ? new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
const horaSeg = d => d ? new Date(d).toLocaleTimeString('pt-BR',
  { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
const pad = n => String(n).padStart(2, '0');
const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const hojeIso = () => iso(new Date());
const somaDias = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d); };
const diasEntre = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5);
const N = v => (v == null || v === '') ? 0 : Number(v);
const dorme = ms => new Promise(r => setTimeout(r, ms));

/* --------------------------------------------------------------- estado */
const S = {
  tela: 'geral',
  de: hojeIso(), ate: hojeIso(), rotuloPeriodo: 'Hoje',
  dados: null,            // agregado do período
  resumo: null,           // resposta leve
  ultimoSucesso: null,
  ultimoErro: null,
  carregando: false,
  atraso: 250,
  // ao vivo
  busca: '', ligaVivo: '', ordemVivo: 'mov', rolagemVivo: 0,
  // histórico
  rank: 'pago', nivel: 'campeonato', ligaHist: '', mercadoHist: '', minApostas: 10,
  // folha de filtros
  folhaAlvo: null
};

/* ----------------------------------------------------------- erro da API */
class ErroApi extends Error {
  constructor(msg, tipo, status) { super(msg); this.tipo = tipo; this.status = status; }
}
function explica(e) {
  if (!e) return 'Não foi possível atualizar os dados.';
  if (e.status === 401 || e.status === 403)
    return 'O token da API foi recusado. Abra o painel principal e informe um token válido.';
  if (e.status === 429)
    return 'A API pediu uma pausa: foram consultas demais em pouco tempo. Tentando mais devevagar.';
  if (e.tipo === 'rede')
    return 'Não foi possível falar com a API. Verifique a conexão.';
  if (e.status >= 500) return 'A API respondeu com erro. Tente de novo em instantes.';
  return 'Não foi possível atualizar os dados.';
}

/* -------------------------------------------------------- cliente da API */
function url(caminho, params) {
  const raiz = cfg.proxy ? cfg.proxy.replace(/\/+$/, '') + '/api/analytics/v1' : cfg.base.replace(/\/+$/, '');
  const u = new URL(raiz + '/' + String(caminho).replace(/^\/+/, ''));
  for (const k in params || {}) if (params[k] !== '' && params[k] != null) u.searchParams.set(k, params[k]);
  return u.toString();
}
async function pedir(caminho, params) {
  const ctrl = new AbortController();
  const corte = setTimeout(() => ctrl.abort(), 45000);
  let r;
  try {
    r = await fetch(url(caminho, params), {
      headers: { Authorization: 'Bearer ' + cfg.token, Accept: 'application/json' },
      cache: 'no-store', signal: ctrl.signal
    });
  } catch (err) {
    throw new ErroApi(err && err.name === 'AbortError' ? 'sem resposta em 45 s' : String(err), 'rede', 0);
  } finally { clearTimeout(corte); }
  const txt = await r.text();
  let j = null;
  try { j = txt ? JSON.parse(txt) : null; } catch (e) { /* resposta não-JSON */ }
  if (!r.ok) throw new ErroApi((j && (j.message || j.error)) || ('HTTP ' + r.status), 'http', r.status);
  return j;
}
const desembrulha = j => (j && Object.prototype.hasOwnProperty.call(j, 'data')) ? j.data : j;
function linhasDe(j) {
  const d = desembrulha(j);
  if (Array.isArray(d)) return d;
  if (d && typeof d === 'object') {
    for (const k of ['items', 'results', 'rows']) if (Array.isArray(d[k])) return d[k];
    return [d];
  }
  return [];
}
function paginacao(j) {
  const d = desembrulha(j);
  for (const o of [j, d]) if (o && typeof o === 'object' && ('hasMore' in o || 'nextCursor' in o))
    return { mais: !!o.hasMore, prox: o.nextCursor || null };
  return { mais: false, prox: null };
}
/* Uma página, com recuo crescente quando a API pede pausa. */
async function pagina(caminho, params, cursor, aviso) {
  const p = Object.assign({}, params);
  if (cursor) p.cursor = cursor;
  let ultimo = null;
  for (let t = 0; t < 6; t++) {
    try {
      const j = await pedir(caminho, p);
      return { linhas: linhasDe(j), pag: paginacao(j) };
    } catch (e) {
      ultimo = e;
      if (e.status === 429) {
        S.atraso = Math.min(2500, S.atraso + 350);
        const espera = Math.min(40000, 2500 * Math.pow(2, t));
        if (aviso) aviso('a API pediu uma pausa; retomando em ' + Math.round(espera / 1000) + ' s');
        await dorme(espera); continue;
      }
      if (e.status >= 500 || e.tipo === 'rede') { await dorme(1500 * (t + 1)); continue; }
      throw e;
    }
  }
  throw ultimo;
}
async function percorrer(caminho, params, aoLote, aviso) {
  let cursor = null, n = 0;
  while (n < 120) {
    const r = await pagina(caminho, params, cursor, aviso);
    aoLote(r.linhas); n++;
    if (!r.pag.mais || !r.pag.prox) return n;
    cursor = r.pag.prox;
    await dorme(S.atraso);
  }
  return n;
}

/* ------------------------------------------------- estado da ligação */
function pintaEstado(texto) {
  const b = $('#bolha'), r = $('#rotEstado');
  const faixa = $('#faixa');
  const desde = S.ultimoSucesso ? Date.now() - S.ultimoSucesso : null;
  let classe = 'bolha', rot = texto || 'ao vivo';

  if (S.carregando) { classe += ' ok pulsa'; rot = texto || 'atualizando'; }
  else if (S.ultimoErro) { classe += ' erro'; rot = 'conexão interrompida'; }
  else if (desde == null) { classe += ''; rot = 'sem dados'; }
  else if (desde > LIMITE_ATRASO) { classe += ' atraso'; rot = 'dados atrasados'; }
  else { classe += ' ok'; rot = texto || 'ao vivo'; }

  b.className = classe;
  r.textContent = rot;
  $('#ultimaAtt').textContent = S.ultimoSucesso
    ? 'Última atualização às ' + horaSeg(S.ultimoSucesso)
    : 'ainda sem dados';

  faixa.className = 'hid';
  faixa.innerHTML = '';
  if (S.ultimoErro) {
    faixa.className = 'faixa erro';
    faixa.appendChild(el('span', {}, explica(S.ultimoErro) +
      (S.ultimoSucesso ? ' Mostrando os dados de ' + horaSeg(S.ultimoSucesso) + '.' : '')));
    faixa.appendChild(el('button', { onclick: () => carregarTudo(true) }, 'Tentar novamente'));
  } else if (desde != null && desde > LIMITE_ATRASO && !S.carregando) {
    faixa.className = 'faixa aviso';
    faixa.appendChild(el('span', {}, 'Os dados são de ' + horaSeg(S.ultimoSucesso) + '.'));
    faixa.appendChild(el('button', { onclick: () => carregarTudo(true) }, 'Atualizar'));
  }
}

/* --------------------------------------------------------- agregação */
function vazio() {
  return {
    partidas: new Map(), horas: new Map(), mercados: new Map(),
    bilhetes: 0, liquidados: 0, abertos: 0, excluidos: 0, simples: 0, multiplos: 0,
    apostadoTotal: 0, apostadoLiq: 0, pagoLiq: 0, apostadoAberto: 0,
    apostadoSimples: 0, pagoSimples: 0, multiplosPago: 0, multiplosApostado: 0,
    selecoes: 0, selLiquidadas: 0, selGanhas: 0, truncado: false
  };
}

async function carregarPesado(aviso) {
  const d = vazio();
  const bil = new Map();

  await percorrer('tickets', { from: S.de, to: S.ate, pageSize: PG }, lote => {
    lote.forEach(t => {
      bil.set(t.id, {
        st: t.status, stake: N(t.stake), gross: N(t.grossPrizeOutflow),
        criado: t.createdAt, mudado: t.updatedAt, user: t.userId
      });
    });
    if (aviso) aviso('bilhetes: ' + inteiro(bil.size));
  }, aviso);

  bil.forEach(b => {
    d.bilhetes++;
    if (b.st === 'CANCELLED' || b.st === 'VOIDED') { d.excluidos++; return; }
    d.apostadoTotal += b.stake;
    const h = b.criado ? new Date(b.criado).getHours() : null;
    if (h != null) {
      let a = d.horas.get(h);
      if (!a) { a = { h: h, apostado: 0, pago: 0, nAp: 0, nPg: 0 }; d.horas.set(h, a); }
      a.apostado += b.stake; a.nAp++;
    }
    if (LIQUIDADOS.indexOf(b.st) >= 0) {
      d.liquidados++; d.apostadoLiq += b.stake; d.pagoLiq += b.gross;
      if (b.gross > 0 && b.mudado) {
        const hp = new Date(b.mudado).getHours();
        let a = d.horas.get(hp);
        if (!a) { a = { h: hp, apostado: 0, pago: 0, nAp: 0, nPg: 0 }; d.horas.set(hp, a); }
        a.pago += b.gross; a.nPg++;
      }
    } else { d.abertos++; d.apostadoAberto += b.stake; }
  });

  /* seleções: contagem por bilhete, primeira seleção, estado das partidas */
  const cont = new Map(), prim = new Map();
  const tocadas = new Map();   // matchId -> Set de ticketIds (sobreposto de propósito)
  let lidas = 0;

  await percorrer('ticket-selections', { from: S.de, to: S.ate, pageSize: PG }, lote => {
    lote.forEach(s => {
      lidas++;
      cont.set(s.ticketId, (cont.get(s.ticketId) || 0) + 1);
      if (!prim.has(s.ticketId)) prim.set(s.ticketId, s);
      const b = bil.get(s.ticketId);
      const valido = b && b.st !== 'CANCELLED' && b.st !== 'VOIDED';

      const mid = s.matchId || '?';
      let p = d.partidas.get(mid);
      if (!p) {
        p = {
          id: mid, liga: s.leagueLabel || s.leagueName || '?', ligaId: s.leagueName || '?',
          casa: s.homeTeamLabel || s.homeTeam || '?', fora: s.awayTeamLabel || s.awayTeam || '?',
          inicio: s.commenceTime || null, placar: null,
          selTotal: 0, selPend: 0, selGanhas: 0, mercados: new Map(),
          bilhetes: new Set(), apostadoToque: 0,
          nSimples: 0, apostadoSimples: 0, pagoSimples: 0, nSimplesPagou: 0,
          nMult: 0, apostadoMult: 0
        };
        d.partidas.set(mid, p);
      }
      if (s.finalScore) p.placar = s.finalScore;
      if (!p.inicio && s.commenceTime) p.inicio = s.commenceTime;
      p.selTotal++;
      const nomeM = s.marketLabel || s.market || '?';
      p.mercados.set(nomeM, (p.mercados.get(nomeM) || 0) + 1);
      if (s.status === 'PENDING') p.selPend++;
      if (s.status === 'WON') p.selGanhas++;
      if (valido && !p.bilhetes.has(s.ticketId)) {
        p.bilhetes.add(s.ticketId);
        p.apostadoToque += b.stake;
      }

      if (valido && LIQUIDADOS.indexOf(b.st) >= 0) {
        d.selLiquidadas++;
        if (s.status === 'WON') d.selGanhas++;
        const k = [s.leagueName || '?', s.market || '?', s.outcome || '', s.point || ''].join('\u0001');
        let m = d.mercados.get(k);
        if (!m) {
          m = {
            liga: s.leagueLabel || s.leagueName || '?', ligaId: s.leagueName || '?',
            mercado: s.marketLabel || s.market || '?', mercadoId: s.market || '?',
            selecao: s.selectionLabel || s.outcome || '', linha: s.point || '',
            nSel: 0, nSelGanhas: 0, n: 0, nPremio: 0, apostado: 0, pago: 0
          };
          d.mercados.set(k, m);
        }
        m.nSel++;
        if (s.status === 'WON') m.nSelGanhas++;
      }
    });
    if (aviso) aviso('seleções: ' + inteiro(lidas));
  }, aviso);
  d.selecoes = lidas;

  /* dinheiro atribuível: só os bilhetes de uma seleção */
  bil.forEach((b, id) => {
    if (b.st === 'CANCELLED' || b.st === 'VOIDED') return;
    const q = cont.get(id) || 0;
    const s = prim.get(id);
    if (q === 1 && s) {
      d.simples++;
      const p = d.partidas.get(s.matchId || '?');
      if (p) {
        p.nSimples++; p.apostadoSimples += b.stake;
        if (LIQUIDADOS.indexOf(b.st) >= 0) {
          p.pagoSimples += b.gross;
          if (b.gross > b.stake) p.nSimplesPagou++;
        }
      }
      if (LIQUIDADOS.indexOf(b.st) >= 0) {
        d.apostadoSimples += b.stake; d.pagoSimples += b.gross;
        const k = [s.leagueName || '?', s.market || '?', s.outcome || '', s.point || ''].join('\u0001');
        const m = d.mercados.get(k);
        if (m) {
          m.n++; m.apostado += b.stake; m.pago += b.gross;
          if (b.gross > b.stake) m.nPremio++;
        }
      }
    } else if (q > 1) {
      d.multiplos++;
      if (LIQUIDADOS.indexOf(b.st) >= 0) {
        d.multiplosApostado += b.stake; d.multiplosPago += b.gross;
      }
      /* O valor de um bilhete múltiplo nao e atribuido a nenhuma partida:
         faze-lo contaria o mesmo pagamento em todos os jogos do bilhete. */
    }
  });
  d.partidas.forEach(p => { p.nMult = p.bilhetes.size - p.nSimples; });
  return d;
}

/* situação de uma partida, do que a API permite afirmar */
const JANELA_JOGO = 4 * 3600 * 1000;   // um jogo nao dura mais que isso
function situacao(p) {
  const ini = p.inicio ? Date.parse(p.inicio) : null;
  const agora = Date.now();
  if (ini == null) return { chave: 'desconhecida', rotulo: 'sem horário', classe: '' };
  if (ini > agora) return { chave: 'futura', rotulo: 'começa ' + hora(p.inicio), classe: '' };
  if (p.selPend > 0) {
    /* Passada a janela de um jogo, pendência deixa de ser jogo rolando e
       passa a ser liquidação atrasada: dizer "ao vivo" ali seria falso. */
    return agora - ini <= JANELA_JOGO
      ? { chave: 'andamento', rotulo: 'em andamento', classe: 'vivo' }
      : { chave: 'aguardando', rotulo: 'aguardando liquidação', classe: 'espera' };
  }
  return { chave: 'encerrada', rotulo: 'encerrada', classe: 'fim' };
}
function decorrido(p) {
  const ini = p.inicio ? Date.parse(p.inicio) : null;
  if (!ini || ini > Date.now()) return null;
  return Math.floor((Date.now() - ini) / 60000);
}

/* =========================================================== TELA GERAL */
function pintaKpis() {
  const c = $('#kpis');
  c.innerHTML = '';
  const d = S.dados;
  const r = S.resumo;

  const aoVivo = d ? Array.from(d.partidas.values()).filter(p => situacao(p).chave === 'andamento').length : null;
  const apostado = d ? d.apostadoTotal : (r ? N(r.entries) : null);
  const pago = d ? d.pagoLiq : (r ? N(r.grossPrizeOutflow) : null);
  const bruto = d ? (d.apostadoLiq - d.pagoLiq) : null;

  const kpi = (rot, valor, criterio, classe, icone) => {
    const n = el('div', { class: 'kpi' });
    n.appendChild(el('div', { class: 'r' }, [icone || null, rot]));
    n.appendChild(el('div', { class: 'v ' + (classe || '') }, valor));
    n.appendChild(el('div', { class: 'c' }, criterio));
    return n;
  };
  c.appendChild(kpi('Jogos ao vivo', aoVivo == null ? '—' : inteiro(aoVivo),
    'Já começaram e ainda têm apostas pendentes', '', el('span', { class: 'ponto-vivo' })));
  c.appendChild(kpi('Valor apostado', apostado == null ? '—' : dinCurto(apostado),
    'Pela data da aposta, sem canceladas e anuladas'));
  const quantas = d ? inteiro(d.liquidados) + ' de ' + inteiro(d.liquidados + d.abertos) + ' apostas' : '';
  c.appendChild(kpi('Pago aos apostadores', pago == null ? '—' : dinCurto(pago),
    d ? 'Creditado nas ' + quantas + ' já liquidadas' : 'Valor creditado nas apostas já liquidadas'));
  c.appendChild(kpi('Resultado bruto', bruto == null ? '—' : dinCurto(bruto),
    d ? 'Apostado menos pago, só nas ' + quantas + ' liquidadas. Antes de custos e impostos'
      : 'Apostado menos pago, nas mesmas apostas liquidadas',
    bruto == null ? '' : (bruto > 0 ? 'pos' : bruto < 0 ? 'neg' : '')));
  if (d && d.abertos) {
    c.appendChild(el('div', { class: 'limite', style: 'grid-column:1/-1;margin-top:0' },
      inteiro(d.abertos) + ' apostas do período ainda estão em aberto, somando ' +
      dinCurto(d.apostadoAberto) + '. O resultado bruto acima é parcial e vai mudar conforme elas liquidam.'));
  }
}

function pintaHoras() {
  const svg = $('#gHora'), sub = $('#subHora');
  svg.innerHTML = '';
  const d = S.dados;
  if (!d || !d.horas.size) {
    sub.textContent = 'Sem apostas no período.';
    svg.setAttribute('viewBox', '0 0 360 40');
    svg.appendChild(mkText(180, 24, 'Nenhum dado por hora', 'meio', 12, 'var(--tx3)'));
    return;
  }
  const horas = [];
  for (let h = 0; h < 24; h++) horas.push(d.horas.get(h) || { h: h, apostado: 0, pago: 0, nAp: 0, nPg: 0 });
  const comDado = horas.filter(x => x.apostado > 0 || x.pago > 0);
  const hMin = comDado.length ? comDado[0].h : 0;
  const hMax = comDado.length ? comDado[comDado.length - 1].h : 23;
  const faixa = horas.filter(x => x.h >= hMin && x.h <= hMax);
  const max = Math.max.apply(null, faixa.map(x => Math.max(x.apostado, x.pago)).concat([1]));

  const fuso = (Intl.DateTimeFormat().resolvedOptions().timeZone) || 'local';
  sub.textContent = 'Em reais, por hora do dia. Apostado pela hora da aposta; pago pela hora da liquidação. ' +
    'Horas no fuso deste aparelho (' + fuso + '); a operação é registrada em America/Sao_Paulo.';

  const L = 6, R = 6, T = 10, B = 20, W = 360, H = 150;
  const larg = (W - L - R) / faixa.length;
  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  const base = H - B;
  svg.appendChild(mkLine(L, base, W - R, base, 'var(--ln2)'));

  faixa.forEach((x, i) => {
    const x0 = L + i * larg;
    const bw = Math.max(2, larg * 0.36);
    const hA = Math.round((x.apostado / max) * (base - T));
    const hP = Math.round((x.pago / max) * (base - T));
    svg.appendChild(mkRect(x0 + larg * 0.08, base - hA, bw, hA, '#185fa5'));
    svg.appendChild(mkRect(x0 + larg * 0.52, base - hP, bw, hP, '#ba7517'));
    if (faixa.length <= 14 || x.h % 3 === 0)
      svg.appendChild(mkText(x0 + larg / 2, H - 6, pad(x.h) + 'h', 'meio', 9, 'var(--tx3)'));
    /* área de toque larga, para o dedo */
    const alvo = mkRect(x0, T, larg, base - T, 'transparent');
    alvo.style.cursor = 'pointer';
    alvo.addEventListener('click', () => mostraHora(x));
    svg.appendChild(alvo);
  });
}
function mostraHora(x) {
  $('#tipHora').innerHTML = '<b>' + pad(x.h) + 'h às ' + pad((x.h + 1) % 24) + 'h</b> · ' +
    'apostado ' + esc(dinheiro(x.apostado)) + ' em ' + esc(inteiro(x.nAp)) + ' apostas · ' +
    'pago ' + esc(dinheiro(x.pago)) + ' em ' + esc(inteiro(x.nPg)) + ' liquidações';
}
function mkRect(x, y, w, h, fill) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  n.setAttribute('x', x); n.setAttribute('y', y);
  n.setAttribute('width', Math.max(0, w)); n.setAttribute('height', Math.max(0, h));
  n.setAttribute('fill', fill); n.setAttribute('rx', '1.5');
  return n;
}
function mkLine(x1, y1, x2, y2, cor) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  n.setAttribute('x1', x1); n.setAttribute('y1', y1); n.setAttribute('x2', x2); n.setAttribute('y2', y2);
  n.setAttribute('stroke', cor); n.setAttribute('stroke-width', '0.6');
  return n;
}
function mkText(x, y, txt, anc, tam, cor) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  n.setAttribute('x', x); n.setAttribute('y', y);
  n.setAttribute('text-anchor', anc === 'meio' ? 'middle' : anc === 'fim' ? 'end' : 'start');
  n.setAttribute('font-size', tam); n.setAttribute('fill', cor);
  n.setAttribute('font-family', 'inherit');
  n.textContent = txt;
  return n;
}

function pintaTopJogos() {
  const c = $('#topJogos');
  c.innerHTML = '';
  const d = S.dados;
  if (!d || !d.partidas.size) {
    c.appendChild(mensagemVazia('Nenhuma aposta no período.', '○'));
    return;
  }
  const lista = Array.from(d.partidas.values())
    .sort((a, b) => b.apostadoToque - a.apostadoToque).slice(0, 8);
  lista.forEach(p => c.appendChild(cartaoPartida(p, true)));
  c.appendChild(el('div', { class: 'limite' },
    'O valor por jogo soma os bilhetes que incluem a partida. Um bilhete múltiplo entra em cada jogo que ele ' +
    'contém, então estes valores se sobrepõem e não devem ser somados entre si.'));
}

function mensagemVazia(txt, ic) {
  return el('div', { class: 'vazio' }, [el('span', { class: 'ic' }, ic || '○'), txt]);
}

function cartaoPartida(p, compacto) {
  const sit = situacao(p);
  const dec = decorrido(p);
  const b = el('button', { class: 'item', onclick: () => abrePartida(p) });
  const topo = el('div', { class: 'item-topo' });
  const esq = el('div', {}, [
    el('div', { class: 'liga' }, p.liga),
    el('div', { class: 'times' }, p.casa + '  ×  ' + p.fora)
  ]);
  topo.appendChild(esq);
  if (p.placar) topo.appendChild(el('div', { class: 'placar' }, p.placar));
  b.appendChild(topo);

  const rot = sit.chave === 'andamento' && dec != null
    ? 'em andamento · começou há ' + dec + ' min'
    : sit.rotulo;
  b.appendChild(el('span', { class: 'sit ' + sit.classe }, [
    sit.chave === 'andamento' ? el('span', { class: 'ponto-vivo' }) : null, rot
  ]));

  b.appendChild(el('div', { class: 'metricas' }, [
    el('span', {}, [inteiro(p.bilhetes.size), ' ', el('b', {}, 'apostas')]),
    el('span', {}, [el('b', {}, dinCurto(p.apostadoToque)), ' apostado']),
    compacto ? null : el('span', {}, [el('b', {}, dinCurto(p.pagoSimples)), ' pago (simples)'])
  ]));
  return b;
}

/* ========================================================= TELA AO VIVO */
function pintaVivo() {
  const c = $('#listaVivo');
  c.innerHTML = '';
  const chips = $('#chipsVivo');
  chips.innerHTML = '';
  if (S.ligaVivo) chips.appendChild(el('button', {
    class: 'chip', onclick: () => { S.ligaVivo = ''; pintaVivo(); }
  }, [nomeLiga(S.ligaVivo), ' ✕']));
  if (S.busca) chips.appendChild(el('button', {
    class: 'chip', onclick: () => { S.busca = ''; $('#buscaTime').value = ''; pintaVivo(); }
  }, ['“' + S.busca + '” ✕']));

  const d = S.dados;
  if (!d) { c.appendChild(mensagemVazia('Carregando os jogos…', '◌')); return; }

  let lista = Array.from(d.partidas.values());
  if (S.ligaVivo) lista = lista.filter(p => p.ligaId === S.ligaVivo);
  if (S.busca) {
    const q = S.busca.toLowerCase();
    lista = lista.filter(p => (p.casa + ' ' + p.fora).toLowerCase().indexOf(q) >= 0);
  }
  const ordem = { andamento: 0, aguardando: 1, encerrada: 2, futura: 3, desconhecida: 4 };
  lista.sort((a, b) => {
    const da = ordem[situacao(a).chave], db = ordem[situacao(b).chave];
    if (da !== db) return da - db;
    if (S.ordemVivo === 'hora') return String(a.inicio || '').localeCompare(String(b.inicio || ''));
    return b.apostadoToque - a.apostadoToque;
  });

  if (!lista.length) {
    c.appendChild(mensagemVazia(
      S.busca || S.ligaVivo ? 'Nenhum jogo com esses filtros.' : 'Nenhum jogo no período.', '○'));
    return;
  }
  const emAndamento = lista.filter(p => situacao(p).chave === 'andamento').length;
  if (!emAndamento) c.appendChild(el('div', { class: 'limite' },
    'Nenhum jogo ao vivo agora. A lista mostra as partidas do período com apostas.'));
  lista.slice(0, 150).forEach(p => c.appendChild(cartaoPartida(p)));
  c.appendChild(el('div', { class: 'limite' },
    'A API não informa o minuto nem o placar durante a partida: o placar aparece só depois da liquidação, ' +
    'e “em andamento” significa que o jogo começou e ainda há apostas pendentes.'));
}
function nomeLiga(id) {
  const d = S.dados;
  if (!d) return id;
  let n = id;
  d.partidas.forEach(p => { if (p.ligaId === id) n = p.liga; });
  return n;
}

/* ------------------------------------------------- detalhe da partida */
function abrePartida(p) {
  S.rolagemVivo = window.scrollY;
  const det = $('#detalhe'), corpo = $('#detCorpo');
  $('#detTitulo').textContent = p.casa + ' × ' + p.fora;
  corpo.innerHTML = '';

  const sit = situacao(p);
  const dec = decorrido(p);
  const cab = el('div', { class: 'card' });
  cab.appendChild(el('div', { class: 'liga' }, p.liga));
  cab.appendChild(el('div', { class: 'times', style: 'font-size:18px' }, p.casa + '  ×  ' + p.fora));
  if (p.placar) cab.appendChild(el('div', { class: 'placar', style: 'margin-top:6px' },
    'Placar final ' + p.placar));
  cab.appendChild(el('span', { class: 'sit ' + sit.classe }, [
    sit.chave === 'andamento' ? el('span', { class: 'ponto-vivo' }) : null,
    sit.chave === 'andamento' && dec != null ? 'em andamento · começou há ' + dec + ' min' : sit.rotulo
  ]));
  corpo.appendChild(cab);

  const pend = p.selPend, liq = p.selTotal - p.selPend;
  const k = el('div', { class: 'kpis' });
  const put = (r, v, c2) => k.appendChild(el('div', { class: 'kpi' }, [
    el('div', { class: 'r' }, r), el('div', { class: 'v' }, v), c2 ? el('div', { class: 'c' }, c2) : null]));
  put('Apostas no jogo', inteiro(p.bilhetes.size), 'Inclui bilhetes múltiplos que passam por aqui');
  put('Valor apostado', dinCurto(p.apostadoToque), 'Soma dos bilhetes que incluem a partida');
  put('Seleções liquidadas', inteiro(liq) + ' de ' + inteiro(p.selTotal),
    pend ? inteiro(pend) + ' ainda em aberto' : 'todas liquidadas');
  put('Pago (apostas simples)', dinCurto(p.pagoSimples),
    inteiro(p.nSimples) + ' apostas simples neste jogo');
  corpo.appendChild(k);

  const resSimples = p.apostadoSimples - p.pagoSimples;
  const cRes = el('div', { class: 'card' });
  cRes.appendChild(el('div', { class: 'titulo-grafico' },
    pend ? 'Resultado parcial da plataforma neste jogo' : 'Resultado da plataforma neste jogo'));
  cRes.appendChild(el('p', { class: 'sub' },
    'Só das apostas simples, onde o valor pode ser atribuído a esta partida.' +
    (pend ? ' Parcial: ainda há ' + inteiro(pend) + ' seleções pendentes.' : '')));
  cRes.appendChild(el('div', { class: 'v ' + (resSimples > 0 ? 'pos' : resSimples < 0 ? 'neg' : ''),
    style: 'font-size:24px;font-weight:500' }, dinheiro(resSimples)));
  corpo.appendChild(cRes);

  /* mercados mais procurados nesta partida */
  const cm = el('div', { class: 'card' });
  cm.appendChild(el('div', { class: 'titulo-grafico' }, 'Quais mercados foram mais procurados?'));
  cm.appendChild(el('p', { class: 'sub' }, 'Por número de seleções nesta partida.'));
  const arr = p.mercados ? Array.from(p.mercados.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8) : [];
  if (arr.length) {
    const max = arr[0][1];
    const bb = el('div', { class: 'barras' });
    arr.forEach(([nome, qtd]) => {
      const b = el('div', { class: 'bl' });
      b.appendChild(el('div', { class: 'bl-topo' }, [
        el('span', { class: 'bl-nome' }, nome),
        el('span', { class: 'bl-val' }, inteiro(qtd))]));
      const tr = el('div', { class: 'bl-tr' });
      tr.appendChild(el('div', { class: 'bl-fl', style: 'left:0;width:' + (qtd / max * 100) + '%' }));
      b.appendChild(tr);
      b.appendChild(el('div', { class: 'bl-n' }, qtd === 1 ? '1 seleção' : inteiro(qtd) + ' seleções'));
      bb.appendChild(b);
    });
    cm.appendChild(bb);
  } else cm.appendChild(el('p', { class: 'sub' }, 'Sem seleções registradas para esta partida.'));
  corpo.appendChild(cm);

  corpo.appendChild(el('div', { class: 'limite' },
    'O valor pago de bilhetes múltiplos fica no bilhete, não na partida, e por isso não entra no resultado ' +
    'acima: atribuí-lo aqui contaria o mesmo pagamento em todos os jogos do bilhete.'));

  det.classList.add('on');
  det.scrollTop = 0;
  document.body.style.overflow = 'hidden';
}
function fechaDetalhe() {
  $('#detalhe').classList.remove('on');
  document.body.style.overflow = '';
  window.scrollTo(0, S.rolagemVivo || 0);
}

/* ======================================================= TELA HISTÓRICO */
const CRITERIOS = {
  pago: { titulo: 'Onde mais dinheiro foi pago?', unidade: 'Total pago aos apostadores, em reais',
          valor: g => g.pago, fmt: dinCurto, sinal: false },
  freq: { titulo: 'Onde o prêmio saiu com mais frequência?',
          unidade: 'Percentual de apostas liquidadas com retorno maior que o valor apostado',
          valor: g => g.n ? (g.nPremio / g.n) * 100 : null, fmt: porcento, sinal: false },
  lucro: { titulo: 'Onde os apostadores mais lucraram?', unidade: 'Pago menos apostado, em reais',
           valor: g => g.pago - g.apostado, fmt: dinCurto, sinal: true },
  casa: { titulo: 'Onde a plataforma teve o melhor resultado bruto?',
          unidade: 'Apostado menos pago, em reais, antes de custos e impostos',
          valor: g => g.apostado - g.pago, fmt: dinCurto, sinal: true }
};

function gruposHist() {
  const d = S.dados;
  if (!d) return [];
  const saida = new Map();
  const junta = (chave, rotulo, sub, fonte) => {
    let g = saida.get(chave);
    if (!g) { g = { chave: chave, rotulo: rotulo, sub: sub, n: 0, nPremio: 0, apostado: 0, pago: 0,
                    nSel: 0, nSelGanhas: 0, partidas: new Set() }; saida.set(chave, g); }
    g.n += fonte.n || 0; g.nPremio += fonte.nPremio || 0;
    g.apostado += fonte.apostado || 0; g.pago += fonte.pago || 0;
    g.nSel += fonte.nSel || 0; g.nSelGanhas += fonte.nSelGanhas || 0;
    return g;
  };

  if (S.nivel === 'partida') {
    d.partidas.forEach(p => {
      if (S.ligaHist && p.ligaId !== S.ligaHist) return;
      junta(p.id, p.casa + ' × ' + p.fora, p.liga, {
        n: p.nSimples, nPremio: p.nSimplesPagou, apostado: p.apostadoSimples, pago: p.pagoSimples
      });
    });
  } else {
    d.mercados.forEach(m => {
      if (S.ligaHist && m.ligaId !== S.ligaHist) return;
      if (S.mercadoHist && m.mercadoId !== S.mercadoHist) return;
      if (S.nivel === 'campeonato') junta(m.ligaId, m.liga, '', m);
      else junta(m.ligaId + '|' + m.mercadoId + '|' + m.selecao + '|' + m.linha,
        m.mercado + (m.selecao ? ' — ' + m.selecao : ''), m.liga, m);
    });
  }
  return Array.from(saida.values()).filter(g => g.n >= S.minApostas);
}

function pintaHist() {
  const chips = $('#chipsHist');
  chips.innerHTML = '';
  if (S.ligaHist) chips.appendChild(el('button', { class: 'chip',
    onclick: () => { S.ligaHist = ''; pintaHist(); } }, [nomeLiga(S.ligaHist), ' ✕']));
  if (S.mercadoHist) chips.appendChild(el('button', { class: 'chip',
    onclick: () => { S.mercadoHist = ''; pintaHist(); } }, [nomeMercado(S.mercadoHist), ' ✕']));
  chips.appendChild(el('span', { class: 'chip', style: 'background:transparent;color:var(--tx2);border-color:var(--ln2)' },
    'mín. ' + S.minApostas + (S.minApostas === 1 ? ' aposta' : ' apostas')));
  chips.appendChild(el('span', { class: 'chip', style: 'background:transparent;color:var(--tx2);border-color:var(--ln2)' },
    S.rotuloPeriodo));

  const crit = CRITERIOS[S.rank];
  $('#tituloRank').textContent = S.mercadoHist && S.nivel === 'campeonato'
    ? 'Em quais campeonatos este mercado teve melhor desempenho?' : crit.titulo;
  $('#subRank').textContent = crit.unidade + ' · ' + S.rotuloPeriodo +
    ' · mínimo de ' + S.minApostas + ' apostas por grupo';

  const alvo = $('#barras');
  alvo.innerHTML = '';
  const d = S.dados;
  if (!d) { alvo.appendChild(mensagemVazia('Carregando…', '◌')); return; }

  const grupos = gruposHist().map(g => ({ g: g, v: crit.valor(g) }))
    .filter(x => x.v != null)
    .sort((a, b) => b.v - a.v).slice(0, 25);

  if (!grupos.length) {
    alvo.appendChild(mensagemVazia(
      'Nenhum grupo com pelo menos ' + S.minApostas + ' apostas liquidadas simples neste período. ' +
      'Baixe o mínimo nos filtros ou amplie o período.', '○'));
    return;
  }
  const vals = grupos.map(x => x.v);
  const maxAbs = Math.max.apply(null, vals.map(Math.abs).concat([1]));
  const temNeg = crit.sinal && vals.some(v => v < 0);

  grupos.forEach(x => {
    const g = x.g, v = x.v;
    const b = el('button', { class: 'bl', onclick: () => abreComposicao(g, crit, v) });
    b.appendChild(el('div', { class: 'bl-topo' }, [
      el('span', { class: 'bl-nome' }, g.rotulo),
      el('span', { class: 'bl-val ' + (crit.sinal ? (v > 0 ? 'v pos' : v < 0 ? 'v neg' : '') : '') },
        (crit.sinal && v > 0 ? '+' : '') + crit.fmt(v))
    ]));
    const tr = el('div', { class: 'bl-tr' });
    if (temNeg) {
      const meio = 50;
      tr.appendChild(el('div', { class: 'bl-zero', style: 'left:' + meio + '%' }));
      const larg = Math.abs(v) / maxAbs * 50;
      tr.appendChild(el('div', {
        class: 'bl-fl ' + (v >= 0 ? 'pos' : 'neg'),
        style: v >= 0 ? 'left:' + meio + '%;width:' + larg + '%'
                      : 'left:' + (meio - larg) + '%;width:' + larg + '%'
      }));
    } else {
      tr.appendChild(el('div', { class: 'bl-fl' + (crit.sinal ? ' pos' : ''),
        style: 'left:0;width:' + (Math.abs(v) / maxAbs * 100) + '%' }));
    }
    b.appendChild(tr);
    b.appendChild(el('div', { class: 'bl-n' },
      inteiro(g.n) + (g.n === 1 ? ' aposta' : ' apostas') +
      (g.sub ? ' · ' + g.sub : '') +
      (g.nSel ? ' · ' + porcento(g.nSelGanhas / g.nSel * 100) + ' das seleções ganharam' : '')));
    alvo.appendChild(b);
  });

  alvo.appendChild(el('div', { class: 'limite' },
    'Os valores em reais vêm só das apostas de uma seleção, onde o dinheiro pode ser atribuído sem duplicar. ' +
    'No período há ' + inteiro(d.multiplos) + ' bilhetes múltiplos, com ' + dinCurto(d.multiplosPago) +
    ' pagos, que ficam fora deste ranking. A frequência de seleções ganhas usa todas as seleções liquidadas.'));
}
function nomeMercado(id) {
  const d = S.dados;
  let n = id;
  if (d) d.mercados.forEach(m => { if (m.mercadoId === id) n = m.mercado; });
  return n;
}

function abreComposicao(g, crit, v) {
  S.rolagemVivo = window.scrollY;
  const det = $('#detalhe'), corpo = $('#detCorpo');
  $('#detTitulo').textContent = g.rotulo;
  corpo.innerHTML = '';
  const c = el('div', { class: 'card' });
  c.appendChild(el('div', { class: 'titulo-grafico' }, crit.titulo));
  c.appendChild(el('p', { class: 'sub' }, crit.unidade));
  c.appendChild(el('div', { class: 'v ' + (crit.sinal ? (v > 0 ? 'pos' : v < 0 ? 'neg' : '') : ''),
    style: 'font-size:26px;font-weight:500' }, crit.fmt(v)));
  corpo.appendChild(c);

  const k = el('div', { class: 'kpis' });
  const put = (r, val, sub) => k.appendChild(el('div', { class: 'kpi' }, [
    el('div', { class: 'r' }, r), el('div', { class: 'v' }, val), sub ? el('div', { class: 'c' }, sub) : null]));
  put('Apostas', inteiro(g.n), 'simples liquidadas');
  put('Apostado', dinCurto(g.apostado), '');
  put('Pago', dinCurto(g.pago), '');
  put('ROI dos apostadores', g.apostado > 0 ? porcento((g.pago - g.apostado) / g.apostado * 100) : 'Sem dados',
    'Lucro ÷ apostado');
  corpo.appendChild(k);

  /* o que compõe o grupo */
  const cc = el('div', { class: 'card' });
  cc.appendChild(el('div', { class: 'titulo-grafico' }, 'O que compõe este valor'));
  const d = S.dados;
  const itens = [];
  if (S.nivel === 'campeonato') {
    d.mercados.forEach(m => { if (m.ligaId === g.chave && m.n > 0)
      itens.push({ nome: m.mercado + (m.selecao ? ' — ' + m.selecao : ''), v: crit.valor(m), n: m.n }); });
  } else if (S.nivel === 'partida') {
    const p = d.partidas.get(g.chave);
    if (p) itens.push({ nome: 'Apostas simples nesta partida', v: v, n: p.nSimples });
  } else {
    d.mercados.forEach(m => {
      const ch = m.ligaId + '|' + m.mercadoId + '|' + m.selecao + '|' + m.linha;
      if (ch === g.chave) itens.push({ nome: m.liga, v: crit.valor(m), n: m.n });
    });
  }
  if (!itens.length) cc.appendChild(el('p', { class: 'sub' }, 'Sem detalhamento disponível para este grupo.'));
  else {
    const max = Math.max.apply(null, itens.map(i => Math.abs(i.v || 0)).concat([1]));
    const bb = el('div', { class: 'barras' });
    itens.sort((a, b2) => (b2.v || 0) - (a.v || 0)).slice(0, 20).forEach(i => {
      const b = el('div', { class: 'bl' });
      b.appendChild(el('div', { class: 'bl-topo' }, [
        el('span', { class: 'bl-nome' }, i.nome),
        el('span', { class: 'bl-val' }, crit.fmt(i.v))]));
      const tr = el('div', { class: 'bl-tr' });
      tr.appendChild(el('div', { class: 'bl-fl' + ((i.v || 0) < 0 ? ' neg' : ''),
        style: 'left:0;width:' + (Math.abs(i.v || 0) / max * 100) + '%' }));
      b.appendChild(tr);
      b.appendChild(el('div', { class: 'bl-n' }, inteiro(i.n) + ' apostas'));
      bb.appendChild(b);
    });
    cc.appendChild(bb);
  }
  corpo.appendChild(cc);

  det.classList.add('on');
  det.scrollTop = 0;
  document.body.style.overflow = 'hidden';
}

/* ======================================================== filtros e navegação */
function abreFolha(alvo) {
  S.folhaAlvo = alvo;
  const corpo = $('#folhaCorpo');
  corpo.innerHTML = '';
  $('#folhaTitulo').textContent = alvo === 'periodo' ? 'Período' : 'Filtros';
  const d = S.dados;

  if (alvo === 'periodo') {
    const opcoes = [
      ['Hoje', () => [hojeIso(), hojeIso()]],
      ['Ontem', () => [somaDias(hojeIso(), -1), somaDias(hojeIso(), -1)]],
      ['Últimos 7 dias', () => [somaDias(hojeIso(), -6), hojeIso()]],
      ['Últimos 15 dias', () => [somaDias(hojeIso(), -14), hojeIso()]]
    ];
    opcoes.forEach(([rot, fn]) => {
      corpo.appendChild(el('button', {
        class: 'btn', style: 'width:100%;margin-bottom:9px;text-align:left',
        onclick: () => { const [a, b] = fn(); S.de = a; S.ate = b; S.rotuloPeriodo = rot;
                         fechaFolha(); carregarTudo(true); }
      }, rot));
    });
    corpo.appendChild(el('label', { class: 'lb' }, 'De'));
    const fi = el('input', { class: 'campo', type: 'date', value: S.de });
    corpo.appendChild(fi);
    corpo.appendChild(el('label', { class: 'lb' }, 'Até'));
    const ti = el('input', { class: 'campo', type: 'date', value: S.ate });
    corpo.appendChild(ti);
    corpo.appendChild(el('p', { class: 'sub', style: 'margin-top:10px' },
      'A API cobre no máximo 31 dias por consulta. Períodos longos levam mais tempo para carregar.'));
    S.folhaAplica = () => {
      if (fi.value && ti.value && diasEntre(fi.value, ti.value) >= 0) {
        S.de = fi.value; S.ate = ti.value;
        S.rotuloPeriodo = fi.value === ti.value ? fi.value.split('-').reverse().join('/')
          : fi.value.split('-').reverse().join('/') + ' a ' + ti.value.split('-').reverse().join('/');
        carregarTudo(true);
      }
    };
    S.folhaLimpa = () => { S.de = hojeIso(); S.ate = hojeIso(); S.rotuloPeriodo = 'Hoje'; carregarTudo(true); };
  } else if (alvo === 'vivo') {
    corpo.appendChild(el('label', { class: 'lb' }, 'Campeonato'));
    const sel = el('select', { class: 'campo' }, el('option', { value: '' }, 'todos'));
    const ligas = new Map();
    if (d) d.partidas.forEach(p => ligas.set(p.ligaId, p.liga));
    Array.from(ligas.entries()).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR')).forEach(([id, n]) => {
      const o = el('option', { value: id }, n); if (id === S.ligaVivo) o.selected = true; sel.appendChild(o);
    });
    corpo.appendChild(sel);
    S.folhaAplica = () => { S.ligaVivo = sel.value; pintaVivo(); };
    S.folhaLimpa = () => { S.ligaVivo = ''; S.busca = ''; $('#buscaTime').value = ''; pintaVivo(); };
  } else {
    corpo.appendChild(el('label', { class: 'lb' }, 'Campeonato'));
    const selL = el('select', { class: 'campo' }, el('option', { value: '' }, 'todos'));
    const ligas = new Map();
    if (d) d.mercados.forEach(m => ligas.set(m.ligaId, m.liga));
    Array.from(ligas.entries()).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR')).forEach(([id, n]) => {
      const o = el('option', { value: id }, n); if (id === S.ligaHist) o.selected = true; selL.appendChild(o);
    });
    corpo.appendChild(selL);

    corpo.appendChild(el('label', { class: 'lb' }, 'Mercado'));
    const selM = el('select', { class: 'campo' }, el('option', { value: '' }, 'todos'));
    const merc = new Map();
    if (d) d.mercados.forEach(m => merc.set(m.mercadoId, m.mercado));
    Array.from(merc.entries()).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR')).forEach(([id, n]) => {
      const o = el('option', { value: id }, n); if (id === S.mercadoHist) o.selected = true; selM.appendChild(o);
    });
    corpo.appendChild(selM);

    corpo.appendChild(el('label', { class: 'lb' }, 'Mínimo de apostas por grupo'));
    const mi = el('input', { class: 'campo', type: 'number', min: '1', value: String(S.minApostas) });
    corpo.appendChild(mi);
    corpo.appendChild(el('p', { class: 'sub', style: 'margin-top:10px' },
      'Um ROI alto vindo de poucas apostas não diz muito. O mínimo evita que grupos minúsculos liderem o ranking.'));
    S.folhaAplica = () => {
      S.ligaHist = selL.value; S.mercadoHist = selM.value;
      S.minApostas = Math.max(1, Number(mi.value) || 1);
      pintaHist();
    };
    S.folhaLimpa = () => { S.ligaHist = ''; S.mercadoHist = ''; S.minApostas = 10; pintaHist(); };
  }
  $('#folha').classList.add('on');
  document.body.style.overflow = 'hidden';
}
function fechaFolha() {
  $('#folha').classList.remove('on');
  document.body.style.overflow = '';
}

function mostraTela(nome) {
  S.tela = nome;
  ['geral', 'vivo', 'hist'].forEach(t => {
    const sec = $('#tela' + t.charAt(0).toUpperCase() + t.slice(1));
    if (sec) sec.classList.toggle('on', t === nome);
  });
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.tela === nome));
  window.scrollTo(0, 0);
  if (nome === 'vivo') pintaVivo();
  if (nome === 'hist') pintaHist();
}

function pintaTudo() {
  $('#rotPeriodo').textContent = S.rotuloPeriodo;
  pintaKpis();
  pintaHoras();
  pintaTopJogos();
  if (S.tela === 'vivo') pintaVivo();
  if (S.tela === 'hist') pintaHist();
  pintaEstado();
}

/* ------------------------------------------------------- carregamento */
async function carregarLeve() {
  if (S.carregando) return;
  try {
    const j = await pedir('financial-summary', { basis: 'current_caixa', from: S.de, to: S.ate });
    const r = desembrulha(j);
    S.resumo = Array.isArray(r) ? (r[0] || {}) : (r || {});
    if (S.resumo.currency) MOEDA = S.resumo.currency;
    S.ultimoSucesso = Date.now();
    S.ultimoErro = null;
    if (!S.dados) pintaKpis();
    pintaEstado();
  } catch (e) {
    S.ultimoErro = e;
    pintaEstado();
  }
}

async function carregarTudo(forcar) {
  if (S.carregando) return;
  S.carregando = true;
  S.ultimoErro = null;
  pintaEstado('atualizando');
  const aviso = txt => { $('#rotEstado').textContent = txt; };
  try {
    await carregarLeve();
    const d = await carregarPesado(aviso);
    S.dados = d;
    S.ultimoSucesso = Date.now();
    S.ultimoErro = null;
    pintaTudo();
  } catch (e) {
    S.ultimoErro = e;
    pintaEstado();
  } finally {
    S.carregando = false;
    pintaEstado();
  }
}

/* ------------------------------------------------------------- ligação */
function ligar() {
  document.querySelectorAll('#nav button').forEach(b =>
    b.addEventListener('click', () => mostraTela(b.dataset.tela)));
  $('#btnPeriodo').addEventListener('click', () => abreFolha('periodo'));
  const bAtt = $('#btnAtualizar');
  if (bAtt) bAtt.addEventListener('click', () => carregarTudo(true));
  $('#btnFiltroVivo').addEventListener('click', () => abreFolha('vivo'));
  $('#btnFiltroHist').addEventListener('click', () => abreFolha('hist'));
  $('#folhaAplicar').addEventListener('click', () => { if (S.folhaAplica) S.folhaAplica(); fechaFolha(); });
  $('#folhaLimpar').addEventListener('click', () => { if (S.folhaLimpa) S.folhaLimpa(); fechaFolha(); });
  $('#folha').addEventListener('click', e => { if (e.target.id === 'folha') fechaFolha(); });
  $('#btnVoltar').addEventListener('click', fechaDetalhe);
  $('#ordMov').addEventListener('click', () => {
    S.ordemVivo = 'mov'; $('#ordMov').classList.add('on'); $('#ordHora').classList.remove('on'); pintaVivo();
  });
  $('#ordHora').addEventListener('click', () => {
    S.ordemVivo = 'hora'; $('#ordHora').classList.add('on'); $('#ordMov').classList.remove('on'); pintaVivo();
  });
  let tb = null;
  $('#buscaTime').addEventListener('input', e => {
    clearTimeout(tb);
    const v = e.target.value;
    tb = setTimeout(() => { S.busca = v.trim(); pintaVivo(); }, 220);
  });
  $('#selRank').addEventListener('change', e => { S.rank = e.target.value; pintaHist(); });
  $('#selNivel').addEventListener('change', e => { S.nivel = e.target.value; pintaHist(); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if ($('#folha').classList.contains('on')) fechaFolha();
    else if ($('#detalhe').classList.contains('on')) fechaDetalhe();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { carregarLeve(); pintaEstado(); }
  });
}

function semToken() {
  document.querySelector('main').innerHTML =
    '<div class="card"><div class="titulo-grafico">Informe o token da API</div>' +
    '<p class="sub">Este painel usa o mesmo acesso do painel principal. Abra o painel, cole o token ' +
    'da API e volte para cá.</p>' +
    '<a class="btn pri" style="display:inline-block;text-decoration:none;text-align:center" ' +
    'href="index.html">Abrir o painel principal</a></div>';
  $('#rotEstado').textContent = 'sem token';
  $('#nav').classList.add('hid');
}

/* --------------------------------------------------------------- início */
ligar();
if (!cfg.token && !cfg.proxy) semToken();
else {
  $('#freq').textContent = 'Indicadores a cada 1 min; jogos e rankings ao atualizar.';
  carregarTudo(true);
  setInterval(carregarLeve, INTERVALO_LEVE);
  setInterval(() => pintaEstado(), 15000);
}
