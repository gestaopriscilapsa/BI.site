/* BI de futebol — 01BETS.
 *
 * Usa o mesmo acesso do painel principal (localStorage bi01.cfg.v1).
 *
 * Modelo de dados: a API guarda o dinheiro no BILHETE e as dimensões
 * (campeonato, partida, mercado, seleção, linha) na SELEÇÃO. Um bilhete de uma
 * seleção pode ser ligado às suas dimensões sem ambiguidade; um bilhete múltiplo
 * não, porque o pagamento é um só para várias partidas. Por isso o carregador
 * monta duas tabelas de fatos — simples e múltiplos — e os rankings financeiros
 * por partida ou mercado usam a primeira, com os múltiplos numa categoria à parte.
 */
'use strict';

const LS = 'bi01.cfg.v1';
const LS_BI = 'bi01.futebol.v1';
const DEF_BASE = 'https://01bets.site/api/analytics/v1';
const DEF_PROXY = 'https://bi-casa-proxy.gestaopriscilapsa.workers.dev';
const PG = 1000;
const LIQ = ['WON', 'LOST', 'CASHED_OUT'];
const ANULADOS = ['CANCELLED', 'VOIDED'];
const INTERVALO_LEVE = 60000;
const LIMITE_ATRASO = 150000;
const JANELA_JOGO = 4 * 3600 * 1000;

const cfg = { token: '', base: DEF_BASE, proxy: DEF_PROXY };
try { const r = localStorage.getItem(LS); if (r) Object.assign(cfg, JSON.parse(r)); } catch (e) {}
if (!cfg.base) cfg.base = DEF_BASE;
if (!cfg.proxy) cfg.proxy = DEF_PROXY;

/* ----------------------------------------------------------- utilidades */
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
let MOEDA = 'BRL';
const din = v => (v == null || isNaN(Number(v))) ? '—'
  : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: MOEDA, maximumFractionDigits: 2 });
const dinC = v => {
  const n = Number(v) || 0, s = n < 0 ? '-' : '', a = Math.abs(n);
  if (a >= 1e6) return s + 'R$ ' + (a / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi';
  if (a >= 1e3) return s + 'R$ ' + (a / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil';
  return din(n);
};
const int = v => (v == null || isNaN(Number(v))) ? '—' : Number(v).toLocaleString('pt-BR');
const pc = v => v == null ? 'Sem dados'
  : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
const dec = (v, n) => v == null ? '—'
  : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: n || 2, maximumFractionDigits: n || 2 });
const un = v => v == null ? '—' : (v > 0 ? '+' : '') + Number(v).toLocaleString('pt-BR',
  { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' u';
const hr = d => d ? new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
const hrS = d => d ? new Date(d).toLocaleTimeString('pt-BR',
  { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
const pad = n => String(n).padStart(2, '0');
const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const hoje = () => iso(new Date());
const maisDias = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d); };
const difDias = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5);
const brData = s => s ? s.split('-').reverse().join('/') : '—';
const N = v => (v == null || v === '') ? 0 : Number(v);
const dorme = ms => new Promise(r => setTimeout(r, ms));
const FONTES = { WEB: 'Site', MOBILE: 'Celular' };
/* a API devolve a chave do esporte; o nome legível fica aqui, e o que não
   estiver mapeado aparece com a própria chave, nunca como "outros" */
const ESPORTES = {
  soccer: 'Futebol', football: 'Futebol americano', basketball: 'Basquete',
  tennis: 'Tênis', volleyball: 'Vôlei', baseball: 'Beisebol', hockey: 'Hóquei',
  mma: 'MMA', boxing: 'Boxe', esports: 'E-sports', cricket: 'Críquete',
  handball: 'Handebol', rugby: 'Rúgbi', futsal: 'Futsal', table_tennis: 'Tênis de mesa',
  darts: 'Dardos', snooker: 'Sinuca', golf: 'Golfe', motorsport: 'Automobilismo'
};
const nomeEsp = k => ESPORTES[String(k || '').toLowerCase()] || k || 'não informado';
/* um bilhete pode cruzar esportes: isso é um grupo próprio, não um chute */
function nomeEsporte(conj) {
  if (!conj || !conj.size) return 'não informado';
  if (conj.size > 1) return 'Múltipla multiesporte';
  return nomeEsp(Array.from(conj)[0]);
}

const MODOS = { PREMATCH: 'Pré-jogo', PRE_MATCH: 'Pré-jogo', 'PRE-MATCH': 'Pré-jogo',
                LIVE: 'Ao vivo', MIXED: 'Misto', MIX: 'Misto' };
const fonteNome = c => FONTES[c] || c || '—';

/* --------------------------------------------------------------- estado */
const S = {
  tela: 'executiva',
  de: hoje(), ate: hoje(), rotPeriodo: 'Hoje',
  fLiga: '', fMercado: '', fSelecao: '', fTipo: '', fFonte: '', fModo: '', fBanca: '', fEsporte: '',
  minVol: 10, valorUnidade: 0, unidadeAuto: true,
  agrup: 'mercado', metrica: 'pago', granBanca: 'dia',
  destaqueSel: null,
  busca: '', ordemVivo: 'mov', rolagem: 0,
  fatos: null, dados: null, resumo: null,
  ultimoSucesso: null, ultimoErro: null, carregando: false, atraso: 250,
  ordemTab: { col: 'pago', dir: -1 }, expandida: null
};
try { const g = localStorage.getItem(LS_BI); if (g) Object.assign(S, JSON.parse(g)); } catch (e) {}
function guarda() {
  try {
    localStorage.setItem(LS_BI, JSON.stringify({
      fLiga: S.fLiga, fMercado: S.fMercado, fSelecao: S.fSelecao, fTipo: S.fTipo,
      fFonte: S.fFonte, fModo: S.fModo, fBanca: S.fBanca, minVol: S.minVol,
      valorUnidade: S.valorUnidade, unidadeAuto: S.unidadeAuto,
      agrup: S.agrup, metrica: S.metrica, granBanca: S.granBanca
    }));
  } catch (e) {}
}

/* ------------------------------------------------------------ erro/API */
class ErroApi extends Error {
  constructor(m, tipo, status) { super(m); this.tipo = tipo; this.status = status; }
}
function explica(e) {
  if (!e) return 'Não foi possível atualizar os dados.';
  if (e.status === 401 || e.status === 403)
    return 'Token da API recusado. Abra o painel principal e informe um token válido.';
  if (e.status === 429) return 'A API pediu uma pausa: consultas demais em pouco tempo.';
  if (e.tipo === 'rede') return 'Não foi possível falar com a API. Verifique a conexão.';
  if (e.status >= 500) return 'A API respondeu com erro. Tente de novo em instantes.';
  return 'Não foi possível atualizar os dados.';
}
function endereco(caminho, p) {
  const raiz = cfg.proxy ? cfg.proxy.replace(/\/+$/, '') + '/api/analytics/v1' : cfg.base.replace(/\/+$/, '');
  const u = new URL(raiz + '/' + String(caminho).replace(/^\/+/, ''));
  for (const k in p || {}) if (p[k] !== '' && p[k] != null) u.searchParams.set(k, p[k]);
  return u.toString();
}
async function pedir(caminho, p) {
  const ctrl = new AbortController();
  const corte = setTimeout(() => ctrl.abort(), 45000);
  let r;
  try {
    r = await fetch(endereco(caminho, p), {
      headers: { Authorization: 'Bearer ' + cfg.token, Accept: 'application/json' },
      cache: 'no-store', signal: ctrl.signal
    });
  } catch (err) {
    throw new ErroApi(err && err.name === 'AbortError' ? 'sem resposta em 45 s' : String(err), 'rede', 0);
  } finally { clearTimeout(corte); }
  const t = await r.text();
  let j = null; try { j = t ? JSON.parse(t) : null; } catch (e) {}
  if (!r.ok) throw new ErroApi((j && (j.message || j.error)) || ('HTTP ' + r.status), 'http', r.status);
  return j;
}
const desem = j => (j && Object.prototype.hasOwnProperty.call(j, 'data')) ? j.data : j;
function linhas(j) {
  const d = desem(j);
  if (Array.isArray(d)) return d;
  if (d && typeof d === 'object') { for (const k of ['items', 'results', 'rows']) if (Array.isArray(d[k])) return d[k]; return [d]; }
  return [];
}
function pag(j) {
  const d = desem(j);
  for (const o of [j, d]) if (o && typeof o === 'object' && ('hasMore' in o || 'nextCursor' in o))
    return { mais: !!o.hasMore, prox: o.nextCursor || null };
  return { mais: false, prox: null };
}
async function umaPagina(caminho, params, cursor, aviso) {
  const p = Object.assign({}, params);
  if (cursor) p.cursor = cursor;
  let ult = null;
  for (let t = 0; t < 6; t++) {
    try { const j = await pedir(caminho, p); return { linhas: linhas(j), pag: pag(j) }; }
    catch (e) {
      ult = e;
      if (e.status === 429) {
        S.atraso = Math.min(2500, S.atraso + 350);
        const esp = Math.min(40000, 2500 * Math.pow(2, t));
        if (aviso) aviso('a API pediu uma pausa; retomando em ' + Math.round(esp / 1000) + ' s');
        await dorme(esp); continue;
      }
      if (e.status >= 500 || e.tipo === 'rede') { await dorme(1500 * (t + 1)); continue; }
      throw e;
    }
  }
  throw ult;
}
async function percorre(caminho, params, aoLote, aviso) {
  let cur = null, n = 0;
  while (n < 200) {
    const r = await umaPagina(caminho, params, cur, aviso);
    aoLote(r.linhas); n++;
    if (!r.pag.mais || !r.pag.prox) return n;
    cur = r.pag.prox;
    await dorme(S.atraso);
  }
  return n;
}

/* a API limita o intervalo por consulta (maxDateRangeDays). Períodos maiores
   são lidos em janelas e somados, em vez de serem recusados. */
function janelasDoPeriodo() {
  const teto = (S.ctx && S.ctx.tetoDias) || 31;
  const out = [];
  let ini = S.de;
  while (difDias(ini, S.ate) >= 0) {
    const fim = difDias(ini, S.ate) + 1 > teto ? maisDias(ini, teto - 1) : S.ate;
    out.push({ de: ini, ate: fim });
    ini = maisDias(fim, 1);
    if (out.length > 24) break;
  }
  return out.length ? out : [{ de: S.de, ate: S.ate }];
}
async function percorreJanelas(caminho, extras, aoLote, aviso) {
  const js = janelasDoPeriodo();
  for (let i = 0; i < js.length; i++) {
    const p = Object.assign({ from: js[i].de, to: js[i].ate, pageSize: PG }, extras || {});
    await percorre(caminho, p, aoLote, aviso);
  }
}

/* ======================================================= carregamento */
async function carregarFatos(aviso) {
  const bil = new Map();
  await percorreJanelas('tickets', null, lote => {
    lote.forEach(t => bil.set(t.id, {
      id: t.id, st: t.status, stake: N(t.stake), pago: N(t.grossPrizeOutflow),
      odd: t.totalOdds != null && t.totalOdds !== '' ? Number(t.totalOdds) : null,
      canal: t.placementChannel || t.originChannel || null,
      metodo: t.creationMethod || null, modo: t.mode || null, user: t.userId,
      cod: t.code || t.ticketCode || t.barcode || t.externalId || t.shortId || null,
      criado: t.createdAt, mudado: t.updatedAt
    }));
    if (aviso) aviso('bilhetes: ' + int(bil.size));
  }, aviso);

  const cont = new Map(), prim = new Map(), esportes = new Map(), liqEm = new Map();
  const partidas = new Map();
  let lidas = 0;
  await percorreJanelas('ticket-selections', null, lote => {
    lote.forEach(s => {
      lidas++;
      cont.set(s.ticketId, (cont.get(s.ticketId) || 0) + 1);
      if (!prim.has(s.ticketId)) prim.set(s.ticketId, s);
      if (s.settledAt) {
        const t = Date.parse(s.settledAt);
        if (!isNaN(t) && (!liqEm.has(s.ticketId) || t > liqEm.get(s.ticketId)))
          liqEm.set(s.ticketId, t);
      }
      const esp = s.sportKey || s.sport || s.sportName || s.sportLabel || null;
      if (esp) {
        if (!esportes.has(s.ticketId)) esportes.set(s.ticketId, new Set());
        esportes.get(s.ticketId).add(esp);
      }
      const b = bil.get(s.ticketId);
      const mid = s.matchId || '?';
      let p = partidas.get(mid);
      if (!p) {
        p = { id: mid, liga: s.leagueLabel || s.leagueName || '?', ligaId: s.leagueName || '?',
              casa: s.homeTeamLabel || s.homeTeam || '?', fora: s.awayTeamLabel || s.awayTeam || '?',
              inicio: s.commenceTime || null, placar: null, selTotal: 0, selPend: 0,
              mercados: new Map(), bilhetes: new Set(), apostado: 0 };
        partidas.set(mid, p);
      }
      if (s.finalScore) p.placar = s.finalScore;
      if (!p.inicio && s.commenceTime) p.inicio = s.commenceTime;
      p.selTotal++;
      if (s.status === 'PENDING') p.selPend++;
      const nm = s.marketLabel || s.market || '?';
      p.mercados.set(nm, (p.mercados.get(nm) || 0) + 1);
      if (b && ANULADOS.indexOf(b.st) < 0 && !p.bilhetes.has(s.ticketId)) {
        p.bilhetes.add(s.ticketId); p.apostado += b.stake;
      }
    });
    if (aviso) aviso('seleções: ' + int(lidas));
  }, aviso);

  /* tabelas de fatos */
  const simples = [], multiplos = [], cancelados = [];
  let anulados = 0, abertos = 0, apostadoAberto = 0;
  bil.forEach((b, id) => {
    if (ANULADOS.indexOf(b.st) >= 0) {
      anulados++;
      /* OPE-05 precisa do cancelado identificado, não só contado */
      cancelados.push({ id: id, user: b.user, st: b.st, stake: b.stake,
                        dia: b.criado ? b.criado.slice(0, 10) : S.de,
                        matchId: (prim.get(id) || {}).matchId || null,
                        criado: b.criado, mudado: b.mudado });
      return;
    }
    const q = cont.get(id) || 0;
    const sel = prim.get(id);
    const liquidado = LIQ.indexOf(b.st) >= 0;
    if (!liquidado) { abertos++; apostadoAberto += b.stake; }
    const base = {
      id: id, dia: b.criado ? b.criado.slice(0, 10) : S.de,
      diaLiq: b.mudado ? b.mudado.slice(0, 10) : null,
      horaAposta: b.criado ? new Date(b.criado).getHours() : null,
      horaPag: b.mudado ? new Date(b.mudado).getHours() : null,
      st: b.st, liquidado: liquidado, stake: b.stake, pago: b.pago, odd: b.odd,
      canal: b.canal, metodo: b.metodo, modo: b.modo, user: b.user, pernas: q,
      cod: b.cod, esporte: nomeEsporte(esportes.get(id)),
      liqEm: liqEm.has(id) ? liqEm.get(id) : null
    };
    if (q === 1 && sel) {
      simples.push(Object.assign(base, {
        matchId: sel.matchId || '?', liga: sel.leagueLabel || sel.leagueName || '?',
        ligaId: sel.leagueName || '?', mercado: sel.marketLabel || sel.market || '?',
        mercadoId: sel.market || '?', selecao: sel.selectionLabel || sel.outcome || '',
        linha: sel.point || '', partida: (sel.homeTeamLabel || '?') + ' × ' + (sel.awayTeamLabel || '?'),
        selStatus: sel.status,
        pernasDet: [perna(sel)]
      }));
    } else if (q > 1) multiplos.push(base);
  });

  let lancamentos = [];
  try {
    await percorreJanelas('cash-entries', null, lote => {
      lote.forEach(l => lancamentos.push({
        tipo: l.type, status: l.status, valor: N(l.amount),
        dia: (l.occurredAt || l.createdAt || '').slice(0, 10),
        direcao: l.transferDirection || null, transferencia: !!l.transferId
      }));
    }, aviso);
  } catch (e) { lancamentos = null; }

  return { simples: simples, multiplos: multiplos, partidas: partidas,
           cancelados: cancelados,
           lancamentos: lancamentos, anulados: anulados, abertos: abertos,
           apostadoAberto: apostadoAberto, totalBilhetes: bil.size, selecoes: lidas };
}

/* --------------------------------------------------- filtros e recortes */
function passaFiltro(f, ehSimples) {
  if (S.fEsporte && f.esporte !== S.fEsporte) return false;
  if (S.fBanca && f.user !== S.fBanca) return false;
  if (S.fFonte && f.canal !== S.fFonte) return false;
  if (S.fModo && f.modo !== S.fModo) return false;
  if (S.fTipo === 'simples' && !ehSimples) return false;
  if (S.fTipo === 'multipla' && ehSimples) return false;
  if (ehSimples) {
    if (S.fLiga && f.ligaId !== S.fLiga) return false;
    if (S.fMercado && f.mercadoId !== S.fMercado) return false;
    if (S.fSelecao && (f.selecao + '|' + f.linha) !== S.fSelecao) return false;
  } else if (S.fLiga || S.fMercado || S.fSelecao) return false;
  return true;
}
function recorte() {
  const F = S.fatos;
  if (!F) return { simples: [], multiplos: [] };
  return {
    simples: F.simples.filter(f => passaFiltro(f, true)),
    multiplos: F.multiplos.filter(f => passaFiltro(f, false))
  };
}
function contaFiltros() {
  return ['fLiga', 'fMercado', 'fSelecao', 'fTipo', 'fFonte', 'fModo', 'fBanca', 'fEsporte']
    .filter(k => S[k]).length;
}

/* unidade: a API não registra unidades, então converte-se pelo valor informado */
function valorUnidade(rows) {
  if (!S.unidadeAuto && S.valorUnidade > 0) return S.valorUnidade;
  const st = rows.filter(r => r.liquidado).map(r => r.stake).filter(v => v > 0).sort((a, b) => a - b);
  if (!st.length) return 0;
  return st[Math.floor(st.length / 2)];   // mediana da entrada
}

/* métricas de um conjunto de apostas liquidadas */
function medir(rows) {
  const liq = rows.filter(r => r.liquidado);
  let stake = 0, pago = 0, vit = 0, der = 0, enc = 0, somaOdd = 0, comOdd = 0;
  liq.forEach(r => {
    stake += r.stake; pago += r.pago;
    if (r.st === 'WON') vit++; else if (r.st === 'LOST') der++; else enc++;
    if (r.odd != null && !isNaN(r.odd)) { somaOdd += r.odd; comOdd++; }
  });
  const lucro = pago - stake;
  const decisoes = vit + der;
  return {
    n: liq.length, nTodas: rows.length, stake: stake, pago: pago, lucro: lucro,
    casa: stake - pago,
    roi: stake > 0 ? (lucro / stake) * 100 : null,
    vitorias: vit, derrotas: der, encerradas: enc, decisoes: decisoes,
    taxaVitoria: decisoes > 0 ? (vit / decisoes) * 100 : null,
    oddMedia: comOdd > 0 ? somaOdd / comOdd : null, comOdd: comOdd
  };
}
function comUnidades(m, vu) {
  m.unidades = vu > 0 ? m.lucro / vu : null;
  return m;
}

/* agrupa o recorte pela dimensão pedida */
function agrupar(rows, como) {
  const g = new Map();
  rows.forEach(r => {
    let chave, rotulo, sub;
    if (como === 'campeonato') { chave = r.ligaId; rotulo = r.liga; sub = ''; }
    else if (como === 'partida') { chave = r.matchId; rotulo = r.partida; sub = r.liga; }
    else if (como === 'fonte') {
      chave = (r.canal || '?') + '|' + (r.modo || '?');
      rotulo = fonteNome(r.canal) + ' · ' + (MODOS[r.modo] || r.modo || '—'); sub = '';
    } else {
      chave = r.ligaId + '|' + r.mercadoId + '|' + r.selecao + '|' + r.linha;
      rotulo = r.mercado + (r.selecao ? ' — ' + r.selecao : ''); sub = r.liga;
    }
    let a = g.get(chave);
    if (!a) { a = { chave: chave, rotulo: rotulo, sub: sub, rows: [] }; g.set(chave, a); }
    a.rows.push(r);
  });
  return Array.from(g.values());
}

/* ====================================================== peças de tela */
function sinalCls(v) { return v == null ? '' : v > 0 ? 'pos' : v < 0 ? 'neg' : ''; }

function barras(host, itens, opc) {
  opc = opc || {};
  host.innerHTML = '';
  if (!itens.length) { host.appendChild(semDados(opc.vazio, opc.dica)); return; }
  const vals = itens.map(i => i.v).filter(v => v != null);
  const maxAbs = Math.max.apply(null, vals.map(Math.abs).concat([1e-9]));
  const temNeg = opc.sinal && vals.some(v => v < 0);
  itens.forEach(i => {
    const sel = opc.selecionado && opc.selecionado === i.chave;
    const b = el('button', { class: 'bl' + (sel ? ' sel' : ''),
      onclick: () => opc.aoTocar && opc.aoTocar(i) });
    b.appendChild(el('div', { class: 'bl-t' }, [
      el('span', { class: 'bl-n' }, i.rotulo),
      el('span', { class: 'bl-v ' + (opc.sinal ? sinalCls(i.v) : '') }, i.texto)
    ]));
    const tr = el('div', { class: 'bl-tr' });
    if (i.v != null) {
      if (temNeg) {
        tr.appendChild(el('div', { class: 'bl-z', style: 'left:50%' }));
        const w = Math.abs(i.v) / maxAbs * 50;
        tr.appendChild(el('div', { class: 'bl-f ' + (i.v >= 0 ? 'pos' : 'neg'),
          style: i.v >= 0 ? 'left:50%;width:' + w + '%' : 'left:' + (50 - w) + '%;width:' + w + '%' }));
      } else {
        tr.appendChild(el('div', { class: 'bl-f' + (opc.sinal ? ' pos' : ''),
          style: 'left:0;width:' + (Math.abs(i.v) / maxAbs * 100) + '%' }));
      }
    }
    b.appendChild(tr);
    if (i.sub) b.appendChild(el('div', { class: 'bl-s' }, i.sub));
    host.appendChild(b);
  });
}
function semDados(qual, dica) {
  const m = {
    filtros: ['Nenhuma aposta para estes filtros', 'Tente limpar algum filtro ou ampliar o período.'],
    api: ['Métrica indisponível na API', 'A API não registra este dado para a sua operação.'],
    volume: ['Nenhum grupo atinge o volume mínimo',
             'Baixe o volume mínimo nos filtros ou amplie o período.'],
    carregando: ['Carregando…', 'Buscando bilhetes e seleções na API.']
  }[qual || 'filtros'];
  const n = el('div', { class: 'vazio' }, [el('span', { class: 'ic' }, '○'),
    el('b', {}, m[0]), m[1]]);
  /* um beco sem saída não ajuda: diga qual mínimo traria resultado */
  if (qual === 'volume' && dica && dica.maior > 0) {
    n.appendChild(el('div', { style: 'margin-top:12px' },
      el('button', { class: 'btn', style: 'max-width:280px;margin:0 auto',
        onclick: () => { S.minVol = dica.maior; const n = $('#inpMin'); if (n) n.value = String(dica.maior);
                         guarda(); pintaTudo(); } },
        'Usar mínimo de ' + dica.maior + (dica.maior === 1 ? ' aposta' : ' apostas'))));
    n.appendChild(el('div', { style: 'font-size:11.5px;color:var(--tx3);margin-top:8px' },
      'O maior grupo do período tem ' + dica.maior +
      (dica.maior === 1 ? ' aposta liquidada.' : ' apostas liquidadas.')));
  }
  return n;
}

function pintaEstado(txt) {
  const b = $('#bolha'), r = $('#rotEstado'), fx = $('#faixa');
  const desde = S.ultimoSucesso ? Date.now() - S.ultimoSucesso : null;
  let cl = 'bolha', rot = txt || 'atualizado';
  if (S.carregando) { cl += ' ok pulsa'; rot = txt || 'carregando'; }
  else if (S.ultimoErro) { cl += ' erro'; rot = 'dados temporariamente desatualizados'; }
  else if (desde == null) { rot = 'sem dados'; }
  else if (desde > LIMITE_ATRASO) { cl += ' atraso'; rot = 'dados atrasados'; }
  else { cl += ' ok'; rot = txt || 'atualizado'; }
  b.className = cl; r.textContent = rot;
  $('#ultimaAtt').textContent = S.ultimoSucesso ? 'às ' + hrS(S.ultimoSucesso) : '—';
  fx.className = 'hid'; fx.innerHTML = '';
  if (S.ultimoErro) {
    fx.className = 'faixa err';
    fx.appendChild(el('span', {}, explica(S.ultimoErro) +
      (S.ultimoSucesso ? ' Mostrando os dados de ' + hrS(S.ultimoSucesso) + '.' : '')));
    fx.appendChild(el('button', { onclick: () => carregar() }, 'Tentar novamente'));
  } else if (desde != null && desde > LIMITE_ATRASO && !S.carregando) {
    fx.className = 'faixa amb';
    fx.appendChild(el('span', {}, 'Dados de ' + hrS(S.ultimoSucesso) + '.'));
    fx.appendChild(el('button', { onclick: () => carregar() }, 'Atualizar'));
  }
}

function pintaChips() {
  const c = $('#chipsAtivos');
  c.innerHTML = '';
  $('#contFiltros').textContent = String(contaFiltros());
  const add = (rot, limpar) => c.appendChild(el('button', { class: 'chip', onclick: () => {
    limpar(); guarda(); pintaTudo();
  } }, [rot, ' ✕']));
  if (S.fLiga) add(nomeDe('liga', S.fLiga), () => { S.fLiga = ''; });
  if (S.fMercado) add(nomeDe('mercado', S.fMercado), () => { S.fMercado = ''; S.fSelecao = ''; });
  if (S.fSelecao) add(S.fSelecao.split('|')[0], () => { S.fSelecao = ''; });
  if (S.fTipo) add(S.fTipo === 'simples' ? 'Simples' : 'Múltiplas', () => { S.fTipo = ''; });
  if (S.fFonte) add(fonteNome(S.fFonte), () => { S.fFonte = ''; });
  if (S.fModo) add(MODOS[S.fModo] || S.fModo, () => { S.fModo = ''; });
  if (S.fBanca) add('Banca: ' + nomeDe('user', S.fBanca), () => { S.fBanca = ''; });
  if (S.fEsporte) add(S.fEsporte, () => { S.fEsporte = ''; });
  else {
    const F = S.fatos;
    const n = F ? new Set(F.simples.concat(F.multiplos).map(r => r.esporte)).size : 0;
    c.appendChild(el('span', { class: 'chip neutro' },
      n > 1 ? n + ' esportes' : (F ? (F.simples[0] || F.multiplos[0] || {}).esporte || 'todos' : 'todos')));
  }
  c.appendChild(el('span', { class: 'chip neutro' }, S.rotPeriodo));
}
function nomeDe(tipo, id) {
  const F = S.fatos;
  if (!F) return id;
  for (const r of F.simples) {
    if (tipo === 'liga' && r.ligaId === id) return r.liga;
    if (tipo === 'mercado' && r.mercadoId === id) return r.mercado;
  }
  if (tipo === 'user') {
    const u = (S.usuarios || []).find(x => x.id === id);
    return u ? u.nome : id;
  }
  return id;
}

/* ===================================================== VISÃO GERAL */
function pintaGeral() {
  const R = recorte();
  const vu = valorUnidade(R.simples.concat(R.multiplos));
  const todos = R.simples.concat(R.multiplos);
  const geral = comUnidades(medir(todos), vu);

  /* --- destaques --- */
  const gruposTodos = agrupar(R.simples, 'mercado')
    .map(g => ({ g: g, m: comUnidades(medir(g.rows), vu) }));
  const grupos = gruposTodos.filter(x => x.m.n >= S.minVol);
  /* se havia grupos e o mínimo zerou a lista, a mensagem precisa dizer isso */
  const motivoVazio = !S.fatos ? 'carregando'
    : gruposTodos.some(x => x.m.n > 0) ? 'volume' : 'filtros';
  const dicaVol = { maior: gruposTodos.reduce((a, x) => Math.max(a, x.m.n), 0) };
  const porPago = agrupar(R.simples, 'partida')
    .map(g => ({ g: g, m: medir(g.rows) })).sort((a, b) => b.m.pago - a.m.pago)[0];
  const maiorRoi = grupos.slice().sort((a, b) => (b.m.roi == null ? -1e9 : b.m.roi) - (a.m.roi == null ? -1e9 : a.m.roi))[0];
  const maiorLucro = grupos.slice().sort((a, b) => b.m.lucro - a.m.lucro)[0];
  const maisApostado = agrupar(R.simples.concat(R.multiplos.map(m => Object.assign({}, m,
    { ligaId: '', mercadoId: 'MULTIPLAS', mercado: 'Múltiplas', selecao: '', linha: '', liga: '' }))), 'mercado')
    .map(g => ({ g: g, m: medir(g.rows) })).sort((a, b) => b.m.nTodas - a.m.nTodas)[0];

  const d = $('#destaques');
  d.innerHTML = '';
  const cartao = (classe, rot, valor, nome, sub, aoTocar) => {
    const b = el('button', { class: 'd ' + (classe || ''), onclick: aoTocar });
    b.appendChild(el('div', { class: 'r' }, rot));
    b.appendChild(el('div', { class: 'v ' + (classe === 'lima' ? '' : sinalCls(valor.n)) }, valor.t));
    b.appendChild(el('div', { class: 'n' }, nome));
    b.appendChild(el('div', { class: 's' }, sub));
    return b;
  };
  d.appendChild(cartao('lima', 'Maior ROI — apostadores',
    { t: maiorRoi ? pc(maiorRoi.m.roi) : 'Sem dados' },
    maiorRoi ? maiorRoi.g.rotulo : '—',
    maiorRoi ? int(maiorRoi.m.n) + ' apostas liquidadas' : 'ajuste o volume mínimo',
    () => maiorRoi && abreGrupo(maiorRoi.g, maiorRoi.m, vu)));
  d.appendChild(cartao('', 'Maior lucro — apostadores',
    { t: maiorLucro ? dinC(maiorLucro.m.lucro) : 'Sem dados', n: maiorLucro ? maiorLucro.m.lucro : null },
    maiorLucro ? maiorLucro.g.rotulo : '—',
    maiorLucro ? un(maiorLucro.m.unidades) + ' · ' + int(maiorLucro.m.n) + ' apostas' : '—',
    () => maiorLucro && abreGrupo(maiorLucro.g, maiorLucro.m, vu)));
  d.appendChild(cartao('', 'Mercado mais apostado',
    { t: maisApostado ? int(maisApostado.m.nTodas) : '—' },
    maisApostado ? maisApostado.g.rotulo : '—',
    maisApostado ? dinC(maisApostado.m.stake) + ' apostados' : '—',
    () => maisApostado && abreGrupo(maisApostado.g, maisApostado.m, vu)));
  d.appendChild(cartao('', 'Maior saída de prêmios — plataforma',
    { t: porPago ? dinC(porPago.m.pago) : 'Sem dados' },
    porPago ? porPago.g.rotulo : '—',
    porPago ? porPago.g.sub + ' · ' + int(porPago.m.n) + ' apostas' : '—',
    () => porPago && abreGrupo(porPago.g, porPago.m, vu)));

  /* --- gráficos --- */
  const comVol = grupos.filter(x => x.m.n >= S.minVol);
  const selK = S.destaqueSel;

  $('#baseRoi').textContent = 'Lucro dos apostadores ÷ apostado, por mercado e seleção. ' +
    'Base: data de liquidação · ' + S.rotPeriodo + ' · mínimo de ' + S.minVol + ' apostas.';
  barras($('#barrasRoi'), comVol.slice().sort((a, b) => (b.m.roi || -1e9) - (a.m.roi || -1e9)).slice(0, 12)
    .map(x => ({ chave: x.g.chave, rotulo: x.g.rotulo, v: x.m.roi, texto: pc(x.m.roi),
                 sub: int(x.m.n) + ' apostas · ' + x.g.sub, g: x.g, m: x.m })),
    { sinal: true, selecionado: selK, vazio: motivoVazio, dica: dicaVol,
      aoTocar: i => alternaSelecao(i) });

  $('#baseUni').textContent = 'Lucro convertido em unidades de ' + din(vu) +
    (S.unidadeAuto ? ' (mediana da entrada; a API não registra unidades)' : ' (valor definido por você)') + '.';
  barras($('#barrasUni'), comVol.slice().sort((a, b) => (b.m.unidades || 0) - (a.m.unidades || 0)).slice(0, 12)
    .map(x => ({ chave: x.g.chave, rotulo: x.g.rotulo, v: x.m.unidades, texto: un(x.m.unidades),
                 sub: int(x.m.n) + ' apostas · ' + dinC(x.m.lucro), g: x.g, m: x.m })),
    { sinal: true, selecionado: selK, vazio: motivoVazio, dica: dicaVol,
      aoTocar: i => alternaSelecao(i) });

  $('#baseVit').textContent = 'Vitórias ÷ (vitórias + derrotas). Encerradas antecipadamente ficam de fora ' +
    'do denominador; anuladas não entram em nenhuma conta.';
  barras($('#barrasVit'), comVol.slice().sort((a, b) => (b.m.taxaVitoria || 0) - (a.m.taxaVitoria || 0)).slice(0, 12)
    .map(x => ({ chave: x.g.chave, rotulo: x.g.rotulo, v: x.m.taxaVitoria, texto: pc(x.m.taxaVitoria),
                 sub: int(x.m.vitorias) + ' vitórias em ' + int(x.m.decisoes) + ' decisões' +
                      (x.m.encerradas ? ' · ' + int(x.m.encerradas) + ' encerradas antes' : ''),
                 g: x.g, m: x.m })),
    { selecionado: selK, vazio: motivoVazio, dica: dicaVol, aoTocar: i => alternaSelecao(i) });

  const comOdd = comVol.filter(x => x.m.oddMedia != null);
  $('#baseOdd').textContent = 'Odd decimal média do bilhete na entrada. ' +
    int(geral.comOdd) + ' de ' + int(geral.n) + ' apostas liquidadas têm odd registrada.';
  barras($('#barrasOdd'), comOdd.slice().sort((a, b) => b.m.oddMedia - a.m.oddMedia).slice(0, 12)
    .map(x => ({ chave: x.g.chave, rotulo: x.g.rotulo, v: x.m.oddMedia, texto: dec(x.m.oddMedia),
                 sub: int(x.m.comOdd) + ' apostas com odd', g: x.g, m: x.m })),
    { selecionado: selK, vazio: motivoVazio, dica: dicaVol, aoTocar: i => alternaSelecao(i) });

  comVol.motivo = motivoVazio; comVol.dica = dicaVol;
  pintaResumo(comVol, vu, geral);
}
function alternaSelecao(i) {
  S.destaqueSel = (S.destaqueSel === i.chave) ? null : i.chave;
  if (S.destaqueSel) {
    const r = i.g.rows[0];
    if (r) { S.fMercado = r.mercadoId; S.fSelecao = r.selecao + '|' + r.linha; }
  } else { S.fMercado = ''; S.fSelecao = ''; }
  guarda(); pintaTudo();
}

/* --------------------------------------------------- resumo por mercado */
const COLS = [
  { k: 'rotulo', r: 'Mercado', txt: x => x.g.rotulo },
  { k: 'n', r: 'Apostas', d: true, txt: x => int(x.m.n) },
  { k: 'taxaVitoria', r: 'Vitória', d: true, txt: x => pc(x.m.taxaVitoria) },
  { k: 'oddMedia', r: 'Odd média', d: true, txt: x => dec(x.m.oddMedia) },
  { k: 'stake', r: 'Apostado', d: true, txt: x => dinC(x.m.stake) },
  { k: 'pago', r: 'Pago', d: true, txt: x => dinC(x.m.pago) },
  { k: 'lucro', r: 'Lucro', d: true, txt: x => dinC(x.m.lucro), sinal: true },
  { k: 'unidades', r: 'Unidades', d: true, txt: x => un(x.m.unidades), sinal: true },
  { k: 'roi', r: 'ROI', d: true, txt: x => pc(x.m.roi), sinal: true }
];
function pintaResumo(itens, vu, geral) {
  $('#baseResumo').textContent = 'Apostas de uma seleção, liquidadas. Base de data: liquidação. ' +
    'Toque numa linha para abrir os detalhes e chegar aos bilhetes.';
  const t = $('#tabResumo');
  t.innerHTML = '';
  if (!itens.length) {
    t.appendChild(el('tbody', {}, el('tr', {}, el('td', {},
      semDados(!S.fatos ? 'carregando' : (itens.motivo || 'volume'), itens.dica)))));
    return;
  }
  const st = S.ordemTab;
  const ord = itens.slice().sort((a, b) => {
    if (st.col === 'rotulo') return a.g.rotulo.localeCompare(b.g.rotulo, 'pt-BR') * st.dir;
    const x = a.m[st.col], y = b.m[st.col];
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return (x - y) * st.dir;
  });
  const thead = el('thead'), tr = el('tr');
  COLS.forEach(c => tr.appendChild(el('th', { class: c.d ? 'd' : '',
    onclick: () => { if (st.col === c.k) st.dir = -st.dir; else { st.col = c.k; st.dir = -1; } pintaGeral(); } },
    c.r + (st.col === c.k ? (st.dir > 0 ? ' ▲' : ' ▼') : ''))));
  thead.appendChild(tr); t.appendChild(thead);

  const tb = el('tbody');
  ord.slice(0, 60).forEach(x => {
    const linha = el('tr', { class: 'lin', onclick: () => {
      S.expandida = S.expandida === x.g.chave ? null : x.g.chave; pintaGeral(); } });
    COLS.forEach(c => linha.appendChild(el('td', {
      class: (c.d ? 'd ' : '') + (c.sinal ? sinalCls(x.m[c.k]) : '') }, c.txt(x))));
    tb.appendChild(linha);
    if (S.expandida === x.g.chave) {
      const td = el('td', { colspan: String(COLS.length) });
      const dl = el('dl');
      [['Campeonato', x.g.sub || '—'], ['Vitórias', int(x.m.vitorias) + ' em ' + int(x.m.decisoes) + ' decisões'],
       ['Encerradas antes', int(x.m.encerradas)], ['Resultado bruto da plataforma', din(x.m.casa)],
       ['Apostas com odd', int(x.m.comOdd) + ' de ' + int(x.m.n)],
       ['Valor de 1 unidade', din(vu)]].forEach(([k, v]) => {
        dl.appendChild(el('dt', {}, k)); dl.appendChild(el('dd', {}, v));
      });
      td.appendChild(dl);
      td.appendChild(el('button', { class: 'btn', style: 'margin-top:12px;max-width:260px',
        onclick: ev => { ev.stopPropagation(); abreGrupo(x.g, x.m, vu); } }, 'Ver partidas e bilhetes'));
      tb.appendChild(el('tr', { class: 'exp' }, td));
    }
  });
  t.appendChild(tb);
}

/* ===================================================== MERCADOS */
const METRICAS = {
  pago: { t: 'Onde houve maior saída de prêmios?', u: 'Total pago aos apostadores, em reais',
          v: m => m.pago, f: dinC, s: false },
  lucro: { t: 'Onde os apostadores mais lucraram?', u: 'Pago menos apostado, em reais',
           v: m => m.lucro, f: dinC, s: true },
  unidades: { t: 'Onde somou mais unidades líquidas?', u: 'Lucro convertido em unidades',
              v: m => m.unidades, f: un, s: true },
  roi: { t: 'Onde o ROI dos apostadores foi maior?', u: 'Lucro ÷ apostado × 100',
         v: m => m.roi, f: pc, s: true },
  casa: { t: 'Onde a plataforma teve melhor resultado bruto?',
          u: 'Apostado menos pago, antes de custos e impostos', v: m => m.casa, f: dinC, s: true }
};
function pintaMercados() {
  const R = recorte();
  const vu = valorUnidade(R.simples.concat(R.multiplos));
  const cr = METRICAS[S.metrica];
  $('#tituloMerc').textContent = cr.t;
  $('#baseMerc').textContent = cr.u + ' · ' + S.rotPeriodo + ' · mínimo de ' + S.minVol +
    ' apostas · base de data: liquidação.';

  const todosGrupos = agrupar(R.simples, S.agrup)
    .map(g => ({ g: g, m: comUnidades(medir(g.rows), vu) }));
  let itens = todosGrupos.filter(x => x.m.n >= S.minVol);
  const motivo = !S.fatos ? 'carregando'
    : todosGrupos.some(x => x.m.n > 0) || R.multiplos.length ? 'volume' : 'filtros';
  const dicaM = { maior: Math.max(todosGrupos.reduce((a, x) => Math.max(a, x.m.n), 0),
                                  R.multiplos.filter(r => r.liquidado).length) };

  /* múltiplos entram como categoria própria, nunca rateados */
  if (!S.fLiga && !S.fMercado && !S.fSelecao && R.multiplos.length) {
    const mm = comUnidades(medir(R.multiplos), vu);
    if (mm.n >= S.minVol) itens.push({
      g: { chave: 'MULTIPLAS', rotulo: 'Múltiplas (categoria à parte)', sub: 'pagamento registrado no bilhete', rows: R.multiplos },
      m: mm, multiplas: true
    });
  }
  const lista = itens.map(x => ({ chave: x.g.chave, rotulo: x.g.rotulo, v: cr.v(x.m),
      texto: cr.v(x.m) == null ? 'Sem dados' : cr.f(cr.v(x.m)),
      sub: int(x.m.n) + ' apostas' + (S.agrup !== 'partida' ? ' · ' + int(numPartidas(x.g.rows)) + ' partidas' : '') +
           (x.g.sub ? ' · ' + x.g.sub : ''),
      g: x.g, m: x.m }))
    .filter(i => i.v != null)
    .sort((a, b) => b.v - a.v).slice(0, 30);
  barras($('#barrasMerc'), lista, { sinal: cr.s, vazio: motivo, dica: dicaM,
    aoTocar: i => abreGrupo(i.g, i.m, vu) });
}
function numPartidas(rows) {
  const s = new Set();
  rows.forEach(r => { if (r.matchId) s.add(r.matchId); });
  return s.size;
}

/* detalhe de um grupo: desce até os bilhetes */
function abreGrupo(g, m, vu) {
  S.rolagem = window.scrollY;
  const d = $('#det'), c = $('#detCorpo');
  $('#detTitulo').textContent = g.rotulo;
  c.innerHTML = '';
  const topo = el('div', { class: 'card' });
  topo.appendChild(el('div', { class: 'pergunta' }, 'O que explica este valor'));
  topo.appendChild(el('p', { class: 'base' }, (g.sub || '') +
    ' · ' + S.rotPeriodo + ' · base de data: liquidação'));
  const dest = el('div', { class: 'dest' });
  const put = (r, v, s, cl) => dest.appendChild(el('div', { class: 'd' }, [
    el('div', { class: 'r' }, r), el('div', { class: 'v ' + (cl || '') }, v),
    s ? el('div', { class: 's' }, s) : null]));
  put('Apostas liquidadas', int(m.n), int(m.vitorias) + ' vitórias em ' + int(m.decisoes) + ' decisões');
  put('ROI dos apostadores', pc(m.roi), 'lucro ÷ apostado', sinalCls(m.roi));
  put('Lucro dos apostadores', dinC(m.lucro), un(m.unidades != null ? m.unidades : (vu ? m.lucro / vu : null)), sinalCls(m.lucro));
  put('Resultado bruto da plataforma', dinC(m.casa), 'antes de custos e impostos', sinalCls(m.casa));
  topo.appendChild(dest);
  c.appendChild(topo);

  /* por partida */
  const porPartida = agrupar(g.rows.filter(r => r.matchId), 'partida')
    .map(x => ({ x: x, mm: medir(x.rows) }))
    .sort((a, b) => b.mm.pago - a.mm.pago).slice(0, 15);
  if (porPartida.length) {
    const cp = el('div', { class: 'card' });
    cp.appendChild(el('div', { class: 'pergunta' }, 'Quais partidas compõem o valor?'));
    cp.appendChild(el('p', { class: 'base' }, 'Por total pago. Toque para ver os bilhetes.'));
    const bh = el('div', { class: 'barras' });
    barras(bh, porPartida.map(p => ({ chave: p.x.chave, rotulo: p.x.rotulo, v: p.mm.pago,
      texto: dinC(p.mm.pago), sub: int(p.mm.n) + ' apostas · ' + p.x.sub,
      g: p.x, m: p.mm })), { aoTocar: i => abreBilhetes(i.g, i.m) });
    cp.appendChild(bh);
    c.appendChild(cp);
  }

  /* bilhetes */
  c.appendChild(blocoBilhetes(g.rows));
  d.classList.add('on'); d.scrollTop = 0;
  document.body.style.overflow = 'hidden';
}
function abreBilhetes(g, m) {
  const c = $('#detCorpo');
  $('#detTitulo').textContent = g.rotulo;
  c.innerHTML = '';
  c.appendChild(blocoBilhetes(g.rows));
  $('#det').scrollTop = 0;
}
/* a API chama a cotação da seleção de lockedPrice; builderGroupOdds aparece
   em apostas criadas pelo apostador */
function cotacao(sel) {
  for (const c of ['lockedPrice', 'builderGroupOdds', 'odds', 'price']) {
    const v = sel[c];
    if (v != null && v !== '' && !isNaN(Number(v))) return Number(v);
  }
  return null;
}
function perna(sel) {
  return {
    liga: sel.leagueLabel || sel.leagueName || '',
    partida: (sel.homeTeamLabel || sel.homeTeam || '?') + ' × ' + (sel.awayTeamLabel || sel.awayTeam || '?'),
    mercado: sel.marketLabel || sel.market || '',
    selecao: sel.selectionLabel || sel.outcome || '',
    linha: sel.point != null && sel.point !== '' ? String(sel.point) : '',
    odd: cotacao(sel),
    st: sel.status || null,
    hora: sel.commenceTime || null
  };
}
function classeSt(st) {
  if (st === 'WON') return 'g';
  if (st === 'LOST') return 'p';
  if (st === 'CASHED_OUT') return 'a';
  return 'n';
}
function rotuloSt(st) {
  if (st === 'WON') return 'Bilhete premiado';
  if (st === 'LOST') return 'Bilhete perdido';
  if (st === 'CASHED_OUT') return 'Encerrado antes do fim';
  if (st === 'PENDING') return 'Em aberto';
  return st || 'sem situação';
}
function iconePerna(st) {
  const c = classeSt(st);
  const ch = st === 'WON' ? '✓' : st === 'LOST' ? '✕' : st === 'CASHED_OUT' ? '↩' : '·';
  return el('span', { class: 'blt-ic ' + (c === 'n' ? 'a' : c) }, ch);
}
function codigo(r) {
  if (r.cod) return String(r.cod);
  return String(r.id).replace(/[^0-9A-Za-z]/g, '').slice(-8).toUpperCase();
}

/* legs on demand: ticket-selections has no ticketId filter, so we read the
   cambista's selections for the period once and keep them by ticket */
const CACHE_PERNAS = new Map();   /* userId -> Map(ticketId -> [perna]) */
async function pernasDoUsuario(userId) {
  if (CACHE_PERNAS.has(userId)) return CACHE_PERNAS.get(userId);
  const porBilhete = new Map();
  await percorre('ticket-selections',
    { from: S.de, to: S.ate, pageSize: PG, userId: userId },
    lote => lote.forEach(sel => {
      const k = sel.ticketId;
      if (!porBilhete.has(k)) porBilhete.set(k, []);
      porBilhete.get(k).push(perna(sel));
    }));
  CACHE_PERNAS.set(userId, porBilhete);
  return porBilhete;
}

function desenhaPernas(host, lista) {
  host.innerHTML = '';
  lista.forEach(l => {
    const c = el('div', { class: 'blt-sel-c' }, [
      l.liga ? el('div', { class: 'blt-liga' }, l.liga) : null,
      el('div', { class: 'blt-jogo' }, l.partida),
      el('div', { class: 'blt-merc' }, [
        document.createTextNode((l.mercado || 'mercado não informado') + ' · '),
        el('b', {}, (l.selecao || '—') + (l.linha ? ' ' + l.linha : ''))
      ])
    ].filter(Boolean));
    host.appendChild(el('div', { class: 'blt-sel' }, [
      iconePerna(l.st), c,
      el('div', { class: 'blt-odd' }, l.odd != null ? dec(l.odd) : '—')
    ]));
  });
}

function desenhaBilhete(r) {
  const lucro = r.pago - r.stake;
  const cs = classeSt(r.st);
  const nome = nomeDe('user', r.user);
  const blt = el('div', { class: 'blt' });
  const c = el('div', { class: 'blt-c' });

  c.appendChild(el('div', { class: 'blt-top' }, [
    el('div', {}, [
      el('div', { class: 'blt-marca' }, '01BETS'),
      el('div', { class: 'blt-cod' }, codigo(r))
    ]),
    el('div', { class: 'blt-meta' }, [
      document.createTextNode(brData(r.dia)),
      el('br'),
      document.createTextNode(nome),
      el('br'),
      document.createTextNode(fonteNome(r.canal))
    ])
  ]));

  const pernas = el('div', { class: 'blt-pernas' });
  if (r.pernasDet && r.pernasDet.length) desenhaPernas(pernas, r.pernasDet);
  else {
    const n = r.pernas || 0;
    const b = el('button', { class: 'btn blt-abrir' },
      'Ver as ' + int(n) + ' seleções deste bilhete');
    b.addEventListener('click', async () => {
      b.disabled = true;
      pernas.innerHTML = '';
      pernas.appendChild(el('div', { class: 'blt-carregando' }, 'buscando as seleções…'));
      try {
        const mapa = await pernasDoUsuario(r.user);
        const lista = mapa.get(r.id) || [];
        if (!lista.length) {
          pernas.innerHTML = '';
          pernas.appendChild(el('div', { class: 'blt-carregando' },
            'as seleções deste bilhete não vieram no período filtrado'));
        } else desenhaPernas(pernas, lista);
      } catch (e) {
        pernas.innerHTML = '';
        pernas.appendChild(el('div', { class: 'blt-carregando' },
          'não deu para buscar: ' + (e && e.message ? e.message : 'erro na API')));
      }
    });
    pernas.appendChild(b);
  }
  c.appendChild(pernas);

  const tot = el('div', { class: 'blt-tot' });
  const lin = (rot, val, cls) => el('div', { class: 'blt-lin' }, [
    el('span', { class: 'r' }, rot),
    el('span', { class: 'v ' + (cls || '') }, val)
  ]);
  tot.appendChild(lin('Apostado', din(r.stake)));
  tot.appendChild(lin(r.pernas > 1 ? 'Odd total' : 'Odd', r.odd != null ? dec(r.odd) : '—'));
  tot.appendChild(lin('Pago ao apostador', din(r.pago)));
  tot.appendChild(lin('Resultado da casa', din(-lucro), sinalCls(-lucro)));
  c.appendChild(tot);

  c.appendChild(el('div', { class: 'blt-sit ' + cs }, rotuloSt(r.st)));
  blt.appendChild(c);
  return blt;
}

function blocoBilhetes(rows) {
  const card = el('div', { class: 'card' });
  card.appendChild(el('div', { class: 'pergunta' }, 'Bilhetes que explicam o resultado'));
  const liq = rows.filter(r => r.liquidado).sort((a, b) => b.pago - a.pago);
  card.appendChild(el('p', { class: 'base' },
    int(liq.length) + ' apostas liquidadas. Mostrando até 24 bilhetes, dos que mais pagaram.'));
  if (!liq.length) { card.appendChild(semDados('filtros')); return card; }
  const g = el('div', { class: 'bilhetes' });
  liq.slice(0, 24).forEach(r => g.appendChild(desenhaBilhete(r)));
  card.appendChild(g);
  return card;
}
function fechaDet() {
  $('#det').classList.remove('on');
  document.body.style.overflow = '';
  window.scrollTo(0, S.rolagem || 0);
}

/* ========================================================= AO VIVO */
function situacao(p) {
  const ini = p.inicio ? Date.parse(p.inicio) : null, ag = Date.now();
  if (ini == null) return { c: 'desconhecida', r: 'sem horário', cl: '' };
  if (ini > ag) return { c: 'futura', r: 'começa ' + hr(p.inicio), cl: '' };
  if (p.selPend > 0) return ag - ini <= JANELA_JOGO
    ? { c: 'andamento', r: 'em andamento', cl: 'vivo' }
    : { c: 'aguardando', r: 'aguardando liquidação', cl: 'espera' };
  return { c: 'encerrada', r: 'encerrada', cl: '' };
}
function pintaVivo() {
  const host = $('#listaVivo');
  host.innerHTML = '';
  const F = S.fatos;
  if (!F) { host.appendChild(semDados('carregando')); return; }
  let lista = Array.from(F.partidas.values());
  if (S.fLiga) lista = lista.filter(p => p.ligaId === S.fLiga);
  if (S.busca) {
    const q = S.busca.toLowerCase();
    lista = lista.filter(p => (p.casa + ' ' + p.fora).toLowerCase().indexOf(q) >= 0);
  }
  const ord = { andamento: 0, aguardando: 1, encerrada: 2, futura: 3, desconhecida: 4 };
  lista.sort((a, b) => {
    const da = ord[situacao(a).c], db = ord[situacao(b).c];
    if (da !== db) return da - db;
    if (S.ordemVivo === 'hora') return String(a.inicio || '').localeCompare(String(b.inicio || ''));
    return b.apostado - a.apostado;
  });
  if (!lista.length) { host.appendChild(semDados('filtros')); return; }
  lista.slice(0, 120).forEach(p => {
    const st = situacao(p);
    const ini = p.inicio ? Date.parse(p.inicio) : null;
    const minutos = ini && ini <= Date.now() ? Math.floor((Date.now() - ini) / 60000) : null;
    const b = el('button', { class: 'item', onclick: () => abrePartida(p) });
    b.appendChild(el('div', { style: 'display:flex;justify-content:space-between;gap:10px' }, [
      el('div', {}, [el('div', { class: 'liga' }, p.liga),
        el('div', { class: 'times' }, p.casa + '  ×  ' + p.fora)]),
      p.placar ? el('div', { class: 'num', style: 'font-size:17px;font-weight:500' }, p.placar) : null
    ]));
    b.appendChild(el('span', { class: 'sit ' + st.cl }, [
      st.c === 'andamento' ? el('span', { class: 'pt' }) : null,
      st.c === 'andamento' && minutos != null ? 'em andamento · começou há ' + minutos + ' min' : st.r]));
    b.appendChild(el('div', { class: 'met' }, [
      el('span', {}, [int(p.bilhetes.size), ' ', el('b', {}, 'apostas')]),
      el('span', {}, [el('b', {}, dinC(p.apostado)), ' apostado'])
    ]));
    host.appendChild(b);
  });
  host.appendChild(el('div', { class: 'nota' },
    'A API não informa minuto nem placar durante a partida: o placar aparece só após a liquidação. ' +
    '“Em andamento” significa que o jogo começou e ainda há seleções pendentes.'));
}
function abrePartida(p) {
  S.rolagem = window.scrollY;
  const c = $('#detCorpo');
  $('#detTitulo').textContent = p.casa + ' × ' + p.fora;
  c.innerHTML = '';
  const st = situacao(p);
  const cab = el('div', { class: 'card' });
  cab.appendChild(el('div', { class: 'liga' }, p.liga));
  cab.appendChild(el('div', { class: 'times', style: 'font-size:18px' }, p.casa + ' × ' + p.fora));
  if (p.placar) cab.appendChild(el('div', { class: 'num', style: 'margin-top:6px;font-size:17px' },
    'Placar final ' + p.placar));
  cab.appendChild(el('span', { class: 'sit ' + st.cl }, st.r));
  c.appendChild(cab);

  const doJogo = (S.fatos.simples || []).filter(r => r.matchId === p.id && passaFiltro(r, true));
  const m = medir(doJogo);
  const parcial = p.selPend > 0;
  const dst = el('div', { class: 'dest' });
  const put = (r, v, s, cl) => dst.appendChild(el('div', { class: 'd' }, [
    el('div', { class: 'r' }, r), el('div', { class: 'v ' + (cl || '') }, v),
    s ? el('div', { class: 's' }, s) : null]));
  put('Apostas no jogo', int(p.bilhetes.size), 'inclui múltiplas que passam por aqui');
  put('Valor apostado', dinC(p.apostado), 'bilhetes que incluem a partida');
  put('Seleções', int(p.selTotal - p.selPend) + ' de ' + int(p.selTotal),
    parcial ? int(p.selPend) + ' ainda em aberto' : 'todas liquidadas');
  put((parcial ? 'Parcial: ' : '') + 'resultado da plataforma', dinC(m.casa),
    'só apostas simples · ' + int(m.n) + ' apostas', sinalCls(m.casa));
  c.appendChild(dst);
  if (parcial) c.appendChild(el('div', { class: 'nota' },
    'Valores parciais: ' + int(p.selPend) + ' seleções ainda não liquidaram e os números vão mudar.'));

  const arr = Array.from(p.mercados.entries()).sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (arr.length) {
    const cm = el('div', { class: 'card' });
    cm.appendChild(el('div', { class: 'pergunta' }, 'Quais mercados tiveram maior volume?'));
    cm.appendChild(el('p', { class: 'base' }, 'Por número de seleções nesta partida.'));
    const bh = el('div', { class: 'barras' });
    barras(bh, arr.map(([nome, q]) => ({ chave: nome, rotulo: nome, v: q, texto: int(q),
      sub: q === 1 ? '1 seleção' : int(q) + ' seleções' })), {});
    cm.appendChild(bh);
    c.appendChild(cm);
  }
  if (doJogo.length) c.appendChild(blocoBilhetes(doJogo));
  $('#det').classList.add('on'); $('#det').scrollTop = 0;
  document.body.style.overflow = 'hidden';
}

/* =========================================================== BANCA */
function chaveGran(dia) {
  if (S.granBanca === 'dia') return dia;
  if (S.granBanca === 'mes') return dia.slice(0, 7);
  const d = new Date(dia + 'T12:00:00');
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return iso(d);
}
function rotuloGran(k) {
  if (S.granBanca === 'mes') return k.split('-').reverse().join('/');
  if (S.granBanca === 'semana') return 'semana de ' + brData(k);
  return brData(k);
}
function pintaBanca() {
  const R = recorte();
  const vu = valorUnidade(R.simples.concat(R.multiplos));
  const todos = R.simples.concat(R.multiplos).filter(r => r.liquidado);
  const geral = comUnidades(medir(todos), vu);

  const d = $('#destBanca');
  d.innerHTML = '';
  const put = (r, v, s, cl) => d.appendChild(el('div', { class: 'd' }, [
    el('div', { class: 'r' }, r), el('div', { class: 'v ' + (cl || '') }, v),
    s ? el('div', { class: 's' }, s) : null]));
  put('Resultado acumulado da plataforma', dinC(geral.casa),
    'apostado menos pago · ' + int(geral.n) + ' apostas', sinalCls(geral.casa));
  put('Lucro acumulado dos apostadores', dinC(geral.lucro), un(geral.unidades), sinalCls(geral.lucro));
  put('Taxa de vitória', pc(geral.taxaVitoria),
    int(geral.vitorias) + ' vitórias em ' + int(geral.decisoes) + ' decisões');
  put('Odd média', dec(geral.oddMedia), int(geral.comOdd) + ' apostas com odd');

  /* série acumulada por data de liquidação */
  const porPeriodo = new Map();
  todos.forEach(r => {
    const k = chaveGran(r.diaLiq || r.dia);
    let a = porPeriodo.get(k);
    if (!a) { a = { k: k, casa: 0, lucro: 0, n: 0, vit: 0, dec: 0 }; porPeriodo.set(k, a); }
    a.casa += r.stake - r.pago; a.lucro += r.pago - r.stake; a.n++;
    if (r.st === 'WON') { a.vit++; a.dec++; } else if (r.st === 'LOST') a.dec++;
  });
  const serie = Array.from(porPeriodo.values()).sort((a, b) => a.k.localeCompare(b.k));
  let acc = 0;
  serie.forEach(x => { acc += x.casa; x.acum = acc; });

  $('#baseBanca').textContent = 'Resultado bruto acumulado da plataforma, por data de liquidação. ' +
    S.rotPeriodo + (contaFiltros() ? ' · com os filtros ativos' : '') + '.';
  desenhaLinha($('#gBanca'), serie, $('#tipBanca'));

  $('#baseVitTempo').textContent = 'Vitórias ÷ decisões em cada período, por data de liquidação.';
  barras($('#barrasVitTempo'), serie.slice(-14).map(x => ({
    chave: x.k, rotulo: rotuloGran(x.k), v: x.dec ? x.vit / x.dec * 100 : null,
    texto: x.dec ? pc(x.vit / x.dec * 100) : 'Sem dados',
    sub: int(x.vit) + ' em ' + int(x.dec) + ' decisões · ' + int(x.n) + ' apostas'
  })), { vazio: 'filtros' });

  /* lançamentos */
  const L = S.fatos ? S.fatos.lancamentos : null;
  const nota = $('#notaBanca');
  if (L == null) {
    $('#baseLanc').textContent = '';
    barras($('#barrasLanc'), [], { vazio: 'api' });
    nota.textContent = 'A API de lançamentos não respondeu nesta carga.';
  } else {
    const val = L.filter(x => x.status === 'APPROVED');
    const porTipo = new Map();
    val.forEach(x => {
      const k = (x.tipo === 'ADVANCE' ? 'Adiantamento' : x.tipo) + (x.transferencia ? ' (transferência)' : '');
      let a = porTipo.get(k);
      if (!a) { a = { k: k, soma: 0, n: 0 }; porTipo.set(k, a); }
      a.soma += x.valor; a.n++;
    });
    $('#baseLanc').textContent = int(val.length) + ' lançamentos aprovados no período' +
      (L.length - val.length ? ' · ' + int(L.length - val.length) + ' anulados, fora da conta' : '') + '.';
    barras($('#barrasLanc'), Array.from(porTipo.values()).map(a => ({
      chave: a.k, rotulo: a.k, v: a.soma, texto: dinC(a.soma),
      sub: int(a.n) + (a.n === 1 ? ' lançamento' : ' lançamentos')
    })), { sinal: true, vazio: 'filtros' });
    nota.textContent = 'Não há "Saldo da banca" aqui porque a API não registra saldo inicial nem ' +
      'depósitos e saques: os únicos lançamentos são adiantamentos e transferências entre usuários. ' +
      'O que o painel mostra é o resultado acumulado das apostas, que é coisa diferente de saldo.';
  }
}
function desenhaLinha(svg, serie, tip) {
  svg.innerHTML = '';
  if (serie.length < 2) {
    svg.setAttribute('viewBox', '0 0 360 40');
    const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    t.setAttribute('x', 180); t.setAttribute('y', 24); t.setAttribute('text-anchor', 'middle');
    t.setAttribute('font-size', '12'); t.setAttribute('fill', '#75797f');
    t.textContent = serie.length ? 'Um único período: a evolução precisa de dois ou mais' : 'Sem dados no período';
    svg.appendChild(t); return;
  }
  const W = 360, H = 160, L = 8, Rr = 8, T = 12, B = 22;
  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  const vals = serie.map(x => x.acum);
  const mn = Math.min.apply(null, vals.concat([0])), mx = Math.max.apply(null, vals.concat([0]));
  const faixa = (mx - mn) || 1;
  const px = i => L + (i / (serie.length - 1)) * (W - L - Rr);
  const py = v => T + (1 - (v - mn) / faixa) * (H - T - B);
  const zero = py(0);
  const ln = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  ln.setAttribute('x1', L); ln.setAttribute('x2', W - Rr); ln.setAttribute('y1', zero); ln.setAttribute('y2', zero);
  ln.setAttribute('stroke', '#42464c'); ln.setAttribute('stroke-width', '0.6');
  ln.setAttribute('stroke-dasharray', '3 3');
  svg.appendChild(ln);
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', serie.map((x, i) => (i ? 'L' : 'M') + px(i) + ' ' + py(x.acum)).join(' '));
  p.setAttribute('fill', 'none'); p.setAttribute('stroke', '#c3f53c'); p.setAttribute('stroke-width', '2');
  p.setAttribute('stroke-linejoin', 'round'); p.setAttribute('stroke-linecap', 'round');
  svg.appendChild(p);
  serie.forEach((x, i) => {
    const cc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    cc.setAttribute('cx', px(i)); cc.setAttribute('cy', py(x.acum)); cc.setAttribute('r', '2.5');
    cc.setAttribute('fill', '#c3f53c');
    svg.appendChild(cc);
    const al = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    al.setAttribute('x', px(i) - (W / serie.length) / 2); al.setAttribute('y', T);
    al.setAttribute('width', W / serie.length); al.setAttribute('height', H - T - B);
    al.setAttribute('fill', 'transparent'); al.style.cursor = 'pointer';
    al.addEventListener('click', () => {
      tip.textContent = rotuloGran(x.k) + ' · acumulado ' + din(x.acum) +
        ' · no período ' + din(x.casa) + ' · ' + int(x.n) + ' apostas';
    });
    svg.appendChild(al);
  });
  [serie[0], serie[serie.length - 1]].forEach((x, j) => {
    const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    t.setAttribute('x', j ? W - Rr : L); t.setAttribute('y', H - 6);
    t.setAttribute('text-anchor', j ? 'end' : 'start');
    t.setAttribute('font-size', '9'); t.setAttribute('fill', '#75797f');
    t.textContent = rotuloGran(x.k);
    svg.appendChild(t);
  });
}

/* ================================================== filtros e navegação */
function opcoes(campo) {
  const F = S.fatos;
  const m = new Map();
  if (!F) return m;
  F.simples.forEach(r => {
    if (campo === 'liga') m.set(r.ligaId, r.liga);
    else if (campo === 'mercado') m.set(r.mercadoId, r.mercado);
    else if (campo === 'selecao' && (!S.fMercado || r.mercadoId === S.fMercado))
      m.set(r.selecao + '|' + r.linha, r.selecao + (r.linha ? '' : ''));
  });
  F.simples.concat(F.multiplos).forEach(r => {
    if (campo === 'fonte' && r.canal) m.set(r.canal, fonteNome(r.canal));
    if (campo === 'modo' && r.modo) m.set(r.modo, MODOS[r.modo] || r.modo);
    if (campo === 'esporte' && r.esporte) m.set(r.esporte, r.esporte);
  });
  return m;
}
/* períodos da seção 5 do MD, calculados sobre o calendário da operação */
function iniSemana(d) {
  const ini = (S.ctx && S.ctx.inicioSemana != null) ? S.ctx.inicioSemana : 1;
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() - ini + 7) % 7));
  return x;
}
function PERIODOS() {
  const h = new Date();
  const s0 = iniSemana(h);
  const sAnt = new Date(s0); sAnt.setDate(sAnt.getDate() - 7);
  const seisAtras = new Date(s0); seisAtras.setDate(seisAtras.getDate() - 35);
  const m0 = new Date(h.getFullYear(), h.getMonth(), 1);
  const mAnt0 = new Date(h.getFullYear(), h.getMonth() - 1, 1);
  const mAnt1 = new Date(h.getFullYear(), h.getMonth(), 0);
  return [
    { rotulo: 'Hoje', de: hoje(), ate: hoje() },
    { rotulo: 'Ontem', de: maisDias(hoje(), -1), ate: maisDias(hoje(), -1) },
    { rotulo: 'Semana atual', de: iso(s0), ate: hoje() },
    { rotulo: 'Semana anterior', de: iso(sAnt), ate: maisDias(iso(s0), -1) },
    { rotulo: 'Últimas 6 semanas', de: iso(seisAtras), ate: hoje() },
    { rotulo: 'Mês atual', de: iso(m0), ate: hoje() },
    { rotulo: 'Mês anterior', de: iso(mAnt0), ate: iso(mAnt1) }
  ];
}
function abreFolha(qual) {
  const c = $('#folhaCorpo');
  c.innerHTML = '';
  $('#folhaTitulo').textContent = qual === 'periodo' ? 'Período' : 'Filtros';
  if (qual === 'periodo') {
    /* os períodos que a base de conhecimento pede, na seção de filtros globais.
       A semana segue o caixaWeekStartsOn declarado pela própria API. */
    PERIODOS().forEach(p => {
      const b = el('button', { class: 'btn', style: 'width:100%;margin-bottom:9px;text-align:left' },
        [document.createTextNode(p.rotulo),
         el('span', { style: 'color:var(--tx3);font-size:12px;margin-left:8px' },
           p.de === p.ate ? brData(p.de) : brData(p.de) + ' a ' + brData(p.ate))]);
      b.addEventListener('click', () => {
        S.de = p.de; S.ate = p.ate; S.rotPeriodo = p.rotulo;
        fechaFolha(); carregar();
      });
      c.appendChild(b);
    });
    c.appendChild(el('label', { class: 'lb' }, 'De'));
    const fi = el('input', { class: 'campo', type: 'date', value: S.de }); c.appendChild(fi);
    c.appendChild(el('label', { class: 'lb' }, 'Até'));
    const ti = el('input', { class: 'campo', type: 'date', value: S.ate }); c.appendChild(ti);
    c.appendChild(el('p', { class: 'base', style: 'margin-top:10px' },
      'Teto de 31 dias por consulta. Períodos longos levam minutos para carregar.'));
    S.aplica = () => {
      if (fi.value && ti.value && difDias(fi.value, ti.value) >= 0) {
        S.de = fi.value; S.ate = ti.value;
        S.rotPeriodo = fi.value === ti.value ? brData(fi.value) : brData(fi.value) + ' a ' + brData(ti.value);
        carregar();
      }
    };
    S.limpa = () => { S.de = hoje(); S.ate = hoje(); S.rotPeriodo = 'Hoje'; carregar(); };
    abrir(); return;
  }

  const sel = (rot, campo, atual) => {
    c.appendChild(el('label', { class: 'lb' }, rot));
    const s = el('select', { class: 'campo' }, el('option', { value: '' }, 'todos'));
    Array.from(opcoes(campo).entries()).sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'pt-BR'))
      .forEach(([id, n]) => { const o = el('option', { value: id }, n); if (id === atual) o.selected = true; s.appendChild(o); });
    c.appendChild(s); return s;
  };
  const sEsp = sel('Esporte', 'esporte', S.fEsporte);
  c.appendChild(el('p', { class: 'base', style: 'margin-top:6px' },
    'Os esportes vêm das seleções lidas no período. Um bilhete que cruza esportes aparece ' +
    'como “Múltipla multiesporte”, para não ser contado duas vezes.'));
  const sLiga = sel('Campeonato', 'liga', S.fLiga);
  const sMerc = sel('Tipo de mercado', 'mercado', S.fMercado);
  const sSel = sel('Seleção e linha', 'selecao', S.fSelecao);

  c.appendChild(el('label', { class: 'lb' }, 'Tipo de aposta'));
  const sTipo = el('select', { class: 'campo' });
  [['', 'todas'], ['simples', 'Simples'], ['multipla', 'Múltipla']].forEach(([v, t]) => {
    const o = el('option', { value: v }, t); if (v === S.fTipo) o.selected = true; sTipo.appendChild(o);
  });
  c.appendChild(sTipo);

  const sFonte = sel('Fonte de postagem', 'fonte', S.fFonte);
  const sModo = sel('Modalidade', 'modo', S.fModo);

  c.appendChild(el('label', { class: 'lb' }, 'Banca analisada'));
  const inB = el('input', { class: 'campo', list: 'listaUsr',
    value: S.fBanca ? nomeDe('user', S.fBanca) : '', placeholder: 'em branco = plataforma inteira' });
  const dl = el('datalist', { id: 'listaUsr' });
  (S.usuarios || []).slice(0, 1200).forEach(u => dl.appendChild(el('option', { value: u.nome })));
  c.appendChild(inB); c.appendChild(dl);
  c.appendChild(el('p', { class: 'base', style: 'margin-top:6px' },
    'A API não marca apostas como “minhas”: o recorte possível é por cambista. Deixando em branco, ' +
    'o resultado é o da plataforma inteira.'));

  c.appendChild(el('label', { class: 'lb' }, 'Volume mínimo (apostas liquidadas)'));
  const inMin = el('input', { class: 'campo', type: 'number', min: '1', value: String(S.minVol) });
  c.appendChild(inMin);

  c.appendChild(el('label', { class: 'lb' }, 'Valor de 1 unidade (R$)'));
  const inU = el('input', { class: 'campo', type: 'number', min: '0', step: '0.01',
    value: S.unidadeAuto ? '' : String(S.valorUnidade), placeholder: 'em branco = mediana da entrada' });
  c.appendChild(inU);
  c.appendChild(el('p', { class: 'base', style: 'margin-top:6px' },
    'A API não registra unidades. Em branco, o painel usa a mediana do valor apostado como unidade.'));

  S.aplica = () => {
    S.fLiga = sLiga.value; S.fMercado = sMerc.value; S.fSelecao = sSel.value;
    S.fTipo = sTipo.value; S.fFonte = sFonte.value; S.fModo = sModo.value;
    S.fEsporte = sEsp.value;
    const t = inB.value.trim().toLowerCase();
    const u = t ? (S.usuarios || []).find(x => x.nome.toLowerCase() === t)
                  || (S.usuarios || []).find(x => x.nome.toLowerCase().indexOf(t) >= 0) : null;
    S.fBanca = u ? u.id : '';
    S.minVol = Math.max(1, Number(inMin.value) || 1);
    if (inU.value && Number(inU.value) > 0) { S.unidadeAuto = false; S.valorUnidade = Number(inU.value); }
    else { S.unidadeAuto = true; S.valorUnidade = 0; }
    S.destaqueSel = null;
    guarda(); pintaTudo();
  };
  S.limpa = () => {
    S.fLiga = S.fMercado = S.fSelecao = S.fTipo = S.fFonte = S.fModo = S.fBanca = S.fEsporte = '';
    S.minVol = 10; S.unidadeAuto = true; S.valorUnidade = 0; S.destaqueSel = null;
    guarda(); pintaTudo();
  };
  abrir();
  function abrir() { $('#folha').classList.add('on'); document.body.style.overflow = 'hidden'; }
}
function fechaFolha() { $('#folha').classList.remove('on'); document.body.style.overflow = ''; }

const TITULOS = { executiva: 'Visão executiva', analises: 'Análises', comercial: 'Comercial e rede',
                  rentabilidade: 'Rentabilidade', esportivo: 'Esportivo e produtos',
                  operacao: 'Operação' };
const TELAS = ['executiva', 'analises', 'comercial', 'rentabilidade', 'esportivo', 'operacao'];
function mostraTela(n) {
  S.tela = n;
  TELAS.forEach(t =>
    $('#tela' + t.charAt(0).toUpperCase() + t.slice(1)).classList.toggle('on', t === n));
  document.querySelectorAll('#nav button, #lado button').forEach(b =>
    b.classList.toggle('on', b.dataset.tela === n));
  $('#tituloTela').textContent = TITULOS[n];
  window.scrollTo(0, 0);
  pintaTela();
}
function pintaTela() {
  if (S.tela === 'executiva') pintaExecutiva();
  else if (S.tela === 'analises') pintaAnalises();
  else if (S.tela === 'comercial') pintaComercial();
  else if (S.tela === 'rentabilidade') pintaRentabilidade();
  else if (S.tela === 'esportivo') pintaEsportivo();
  else if (S.tela === 'operacao') pintaOperacao();
}
function pintaTudo() {
  $('#rotPeriodo').textContent = S.rotPeriodo;
  pintaChips();
  pintaTela();
  pintaEstado();
}

/* ------------------------------------------------------- carregamento */
async function carregarLeve() {
  if (S.carregando) return;
  try {
    const r = desem(await pedir('financial-summary', { basis: 'current_caixa', from: S.de, to: S.ate }));
    S.resumo = Array.isArray(r) ? (r[0] || {}) : (r || {});
    if (S.resumo.currency) MOEDA = S.resumo.currency;
    S.ultimoSucesso = Date.now(); S.ultimoErro = null;
  } catch (e) { S.ultimoErro = e; }
  pintaEstado();
}
/* o contexto diz o fuso da operação, o início da semana do Caixa, o teto de
   dias por consulta e o instante da extração. Nada disso é suposto aqui. */
async function contexto() {
  if (S.ctx) return S.ctx;
  try {
    const j = await pedir('context');
    const d = desem(j) || {};
    S.ctx = {
      fuso: d.timezone || null,
      inicioSemana: d.caixaWeekStartsOn != null ? d.caixaWeekStartsOn : null,
      tetoDias: d.maxDateRangeDays || 31,
      moeda: d.currency || 'BRL',
      operador: d.operator || null,
      coberturaGerente: (d.managerCommissionCoverage || {}).firstEligibleWeekStart || null,
      coberturaGerenteArea: (d.areaManagerCommissionCoverage || {}).firstEligibleWeekStart || null,
      extraidoEm: (j && j.metadata && j.metadata.retrievedAt) || null,
      faltaNaoEhZero: !!(j && j.metadata && j.metadata.missingCoverageIsZero === false)
    };
    if (S.ctx.moeda) MOEDA = S.ctx.moeda;
  } catch (e) { S.ctx = null; }
  return S.ctx;
}
async function usuarios() {
  if (S.usuarios) return;
  try {
    const out = [];
    await percorre('users', { pageSize: PG }, lote => lote.forEach(u =>
      out.push({ id: u.id, nome: u.name || u.username || u.id })));
    S.usuarios = out;
  } catch (e) { S.usuarios = []; }
}
async function carregar() {
  if (S.carregando) return;
  S.carregando = true; S.ultimoErro = null;
  pintaEstado('carregando');
  const aviso = t => { $('#rotEstado').textContent = t; };
  try {
    await carregarLeve();
    await contexto();             /* fuso, início de semana e teto de dias, da própria API */
    usuarios().catch(() => {});   /* nomes dos operadores, sem bloquear a leitura */
    S.fatos = await carregarFatos(aviso);
    S.ultimoSucesso = Date.now(); S.ultimoErro = null;
    pintaTudo();
  } catch (e) {
    S.ultimoErro = e; pintaEstado();
  } finally { S.carregando = false; pintaEstado(); }
}

function ligar() {
  document.querySelectorAll('#nav button, #lado button').forEach(b =>
    b.addEventListener('click', () => mostraTela(b.dataset.tela)));
  $('#btnPeriodo').addEventListener('click', () => abreFolha('periodo'));
  $('#btnFiltros').addEventListener('click', () => { usuarios().then(() => abreFolha('filtros')); });
  $('#btnAtt').addEventListener('click', () => carregar());
  $('#folhaAplicar').addEventListener('click', () => { if (S.aplica) S.aplica(); fechaFolha(); });
  $('#folhaLimpar').addEventListener('click', () => { if (S.limpa) S.limpa(); fechaFolha(); });
  $('#folha').addEventListener('click', e => { if (e.target.id === 'folha') fechaFolha(); });
  $('#btnVoltar').addEventListener('click', fechaDet);
  /* controles que viviam nas telas antigas: ligados só se existirem */
  const liga = (sel, ev, fn) => { const n = $(sel); if (n) n.addEventListener(ev, fn); };
  liga('#selAgrup', 'change', e => { S.agrup = e.target.value; guarda(); pintaTela(); });
  liga('#selMetrica', 'change', e => { S.metrica = e.target.value; guarda(); pintaTela(); });
  liga('#inpMin', 'change', e => {
    S.minVol = Math.max(1, Number(e.target.value) || 1); guarda(); pintaTela(); pintaChips(); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const vb = $('#verbete');
    if (vb && vb.classList.contains('on')) vb.classList.remove('on');
    else if ($('#folha').classList.contains('on')) fechaFolha();
    else if ($('#det').classList.contains('on')) fechaDet();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) carregarLeve(); });
  const val = (sel, v) => { const n = $(sel); if (n) n.value = v; };
  val('#inpMin', String(S.minVol));
  val('#selAgrup', S.agrup);
  val('#selMetrica', S.metrica);
}

ligar();
if (!cfg.token && !cfg.proxy) {
  document.querySelector('main').innerHTML =
    '<div class="card"><div class="pergunta">Informe o token da API</div>' +
    '<p class="base">Este painel usa o mesmo acesso do painel principal.</p>' +
    '<a class="btn pri" style="display:inline-block;text-decoration:none;text-align:center" href="index.html">Abrir o painel principal</a></div>';
  $('#rotEstado').textContent = 'sem token';
} else {
  pintaChips();
  carregar();
  setInterval(carregarLeve, INTERVALO_LEVE);
  setInterval(() => pintaEstado(), 15000);
}
