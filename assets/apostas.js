/* Dashboard de apostas de futebol.
 *
 * Como os valores existem no bilhete e nao na selecao, o dinheiro so pode ser
 * atribuido a uma partida/mercado quando o bilhete tem UMA unica selecao.
 * Bilhetes com duas ou mais selecoes entram num bloco proprio, sem rateio.
 * A taxa de acerto, essa sim, usa todas as selecoes de todos os bilhetes.
 *
 * Campos reais da API usados aqui:
 *   tickets:            id, userId, status, stake, grossPrizeOutflow,
 *                       netPlayerPayout, prizeCommissionAmount, totalOdds, createdAt
 *   ticket-selections:  ticketId, matchId, leagueName, leagueLabel, market,
 *                       marketLabel, outcome, point, selectionLabel,
 *                       homeTeamLabel, awayTeamLabel, status, commenceTime
 */
'use strict';

const AP = {
  LIQUIDADOS: ['WON', 'LOST', 'CASHED_OUT'],   // excluidos: CANCELLED, VOIDED
  PG: 1000,
  SEP: '\u0001',
  cache: new Map(),
  dados: null,
  aba: 'partidas',
  minApostas: 10,
  fLiga: '',
  fEsporte: 'soccer',
  fMercado: '',
  fUsuario: '',
  base: 'gross',          // gross = valor creditado; net = apos comissao de premio
  ordem: { col: 'pago', dir: -1 },
  ordem2: { col: 'pago', dir: -1 },
  mercadoFoco: '',
  atraso: 200,        // pausa entre paginas, em ms; sobe sozinha se a API reclamar
  carregando: false
};

const dorme = ms => new Promise(r => setTimeout(r, ms));

/* Uma pagina. A API limita a frequencia de chamadas e responde 429 quando
   passamos do ponto; a espera cresce a cada tentativa e o ritmo geral do
   carregamento desacelera de vez, para o resto da sessao. */
async function apPagina(path, params, cursor, aviso) {
  const p = Object.assign({}, params);
  if (cursor) p.cursor = cursor;
  let ultima = null;
  for (let t = 0; t < 7; t++) {
    try {
      const res = await apiGet(path, p);
      const d = unwrap(res);
      const linhas = Array.isArray(d) ? d : ((d && d.items) || []);
      const info = pageInfo(res);
      return { linhas: linhas, hasMore: info.hasMore, next: info.nextCursor };
    } catch (e) {
      ultima = e;
      if (e.status === 429) {
        AP.atraso = Math.min(2500, AP.atraso + 300);
        const espera = Math.min(45000, 2500 * Math.pow(2, t));
        if (aviso) aviso('a API pediu uma pausa; aguardando ' + Math.round(espera / 1000) + ' s');
        await dorme(espera);
        continue;
      }
      if (e.status >= 500 || e.kind === 'network') { await dorme(1500 * (t + 1)); continue; }
      throw e;
    }
  }
  throw ultima || new Error('falha ao consultar ' + path);
}

/* Percorre todas as paginas entregando cada lote, sem guardar o bruto. */
async function apPercorre(path, params, aoLote, aviso) {
  let cursor = null, pag = 0;
  while (pag < 400) {
    const r = await apPagina(path, params, cursor, aviso);
    aoLote(r.linhas);
    pag++;
    if (!r.hasMore || !r.next) return pag;
    cursor = r.next;
    await dorme(AP.atraso);
  }
  throw new Error('a consulta a ' + path + ' excedeu 400 páginas; reduza o período');
}

const N = v => (v == null || v === '' ? 0 : Number(v));

/* Agrega um dia inteiro em estruturas pequenas. O bruto e descartado. */
async function apCarregaDia(dia, prog) {
  if (AP.cache.has(dia)) return AP.cache.get(dia);

  const bil = new Map();        // ticketId -> {u, st, stake, gross, net}
  let lidosT = 0;
  const aviso = m => { if (prog) prog(dia, m, lidosT, 0); };
  await apPercorre('tickets', { from: dia, to: dia, pageSize: AP.PG }, lote => {
    lote.forEach(t => {
      bil.set(t.id, {
        u: t.userId, st: t.status,
        stake: N(t.stake), gross: N(t.grossPrizeOutflow), net: N(t.netPlayerPayout)
      });
    });
    lidosT += lote.length;
    if (prog) prog(dia, 'bilhetes', lidosT, 0);
  }, aviso);

  const cont = new Map();       // ticketId -> nº de selecoes
  const prim = new Map();       // ticketId -> primeira selecao (serve se nº = 1)
  const sel = new Map();        // chave liga|mercado|outcome|point -> contagens de selecao
  let lidosS = 0;

  let selLiquidadas = 0;
  await apPercorre('ticket-selections', { from: dia, to: dia, pageSize: AP.PG }, lote => {
    lote.forEach(s => {
      cont.set(s.ticketId, (cont.get(s.ticketId) || 0) + 1);
      if (!prim.has(s.ticketId)) prim.set(s.ticketId, s);
      /* A taxa de acerto so considera selecoes de bilhetes liquidados:
         cancelados e anulados ficam de fora, como no resto do painel. */
      const b = bil.get(s.ticketId);
      if (!b || AP.LIQUIDADOS.indexOf(b.st) < 0) return;
      selLiquidadas++;
      const k = [s.leagueName || '?', s.market || '?', s.outcome || '', s.point || ''].join(AP.SEP);
      let a = sel.get(k);
      if (!a) {
        a = {
          liga: s.leagueLabel || s.leagueName || '?',
          mercado: s.marketLabel || s.market || '?',
          selecao: s.selectionLabel || s.outcome || '',
          linha: s.point || '',
          mercadoId: s.market || '?',
          ligaId: s.leagueName || '?',
          esporte: s.sportLabel || s.sportKey || '?',
          esporteId: s.sportKey || '?',
          nSel: 0, nSelGanhas: 0,
          n: 0, nPagou: 0, nLucro: 0, stake: 0, pago: 0, usuarios: new Set()
        };
        sel.set(k, a);
      }
      a.nSel++;
      if (s.status === 'WON') a.nSelGanhas++;
    });
    lidosS += lote.length;
    if (prog) prog(dia, 'seleções', lidosT, lidosS);
  }, m => { if (prog) prog(dia, m, lidosT, lidosS); });

  /* Dinheiro: so dos bilhetes de uma selecao. */
  const part = new Map();
  const mult = { n: 0, stake: 0, pago: 0, nPagou: 0, nLucro: 0, usuarios: new Set() };
  let nSimples = 0, nMult = 0, nExcluidos = 0;

  bil.forEach((b, id) => {
    if (AP.LIQUIDADOS.indexOf(b.st) < 0) { nExcluidos++; return; }
    const q = cont.get(id) || 0;
    const valor = b;
    if (q === 1) {
      nSimples++;
      const s = prim.get(id);
      if (!s) return;
      const k = [s.leagueName || '?', s.market || '?', s.outcome || '', s.point || ''].join(AP.SEP);
      const a = sel.get(k);
      if (a) { a.n++; a.stake += valor.stake; a.pago += valor.gross; a.pagoNet = (a.pagoNet || 0) + valor.net;
               if (valor.gross > 0) a.nPagou++;
               if (valor.gross > valor.stake) a.nLucro++;
               a.usuarios.add(valor.u); }
      const mid = s.matchId || '?';
      let p = part.get(mid);
      if (!p) {
        p = { id: mid, data: s.commenceTime || s.ticketCreatedAt || dia,
              liga: s.leagueLabel || s.leagueName || '?', ligaId: s.leagueName || '?',
              esporte: s.sportLabel || s.sportKey || '?', esporteId: s.sportKey || '?',
              casa: s.homeTeamLabel || s.homeTeam || '?', fora: s.awayTeamLabel || s.awayTeam || '?',
              n: 0, nPagou: 0, nLucro: 0, stake: 0, pago: 0, pagoNet: 0, usuarios: new Set() };
        part.set(mid, p);
      }
      p.n++; p.stake += valor.stake; p.pago += valor.gross; p.pagoNet += valor.net;
      if (valor.gross > 0) p.nPagou++;
      if (valor.gross > valor.stake) p.nLucro++;
      p.usuarios.add(valor.u);
    } else if (q > 1) {
      nMult++;
      mult.n++; mult.stake += valor.stake; mult.pago += valor.gross;
      if (valor.gross > 0) mult.nPagou++;
      if (valor.gross > valor.stake) mult.nLucro++;
      mult.usuarios.add(valor.u);
    }
  });

  const r = {
    dia: dia,
    bilhetes: bil.size, liquidados: nSimples + nMult, simples: nSimples,
    multiplas: nMult, excluidos: nExcluidos, selecoes: lidosS,
    selecoesLiquidadas: selLiquidadas,
    partidas: part, combos: sel, mult: mult
  };
  AP.cache.set(dia, r);
  return r;
}

function apDias(de, ate) {
  const out = [];
  let d = de;
  let guarda = 0;
  while (daysBetween(d, ate) >= 0 && guarda++ < 400) { out.push(d); d = addDays(d, 1); }
  return out;
}

/* Soma os dias ja agregados num unico conjunto. */
function apJunta(dias) {
  const partidas = new Map(), combos = new Map();
  const mult = { n: 0, stake: 0, pago: 0, nPagou: 0, nLucro: 0 };
  let bilhetes = 0, liquidados = 0, simples = 0, multiplas = 0, excluidos = 0, selecoes = 0, selLiq = 0;

  dias.forEach(d => {
    bilhetes += d.bilhetes; liquidados += d.liquidados; simples += d.simples;
    multiplas += d.multiplas; excluidos += d.excluidos; selecoes += d.selecoes;
    selLiq += d.selecoesLiquidadas || 0;
    mult.n += d.mult.n; mult.stake += d.mult.stake; mult.pago += d.mult.pago;
    mult.nPagou += d.mult.nPagou; mult.nLucro += d.mult.nLucro;

    d.partidas.forEach((p, k) => {
      let a = partidas.get(k);
      if (!a) { a = Object.assign({}, p, { usuarios: new Set(p.usuarios) }); partidas.set(k, a); }
      else {
        a.n += p.n; a.nPagou += p.nPagou; a.nLucro += p.nLucro;
        a.stake += p.stake; a.pago += p.pago; a.pagoNet += p.pagoNet;
        p.usuarios.forEach(u => a.usuarios.add(u));
        if (String(p.data) < String(a.data)) a.data = p.data;
      }
    });
    d.combos.forEach((c, k) => {
      let a = combos.get(k);
      if (!a) { a = Object.assign({}, c, { usuarios: new Set(c.usuarios) }); combos.set(k, a); }
      else {
        a.nSel += c.nSel; a.nSelGanhas += c.nSelGanhas;
        a.n += c.n; a.nPagou += c.nPagou; a.nLucro += c.nLucro;
        a.stake += c.stake; a.pago += c.pago; a.pagoNet = (a.pagoNet || 0) + (c.pagoNet || 0);
        c.usuarios.forEach(u => a.usuarios.add(u));
      }
    });
  });

  return { partidas: partidas, combos: combos, mult: mult, bilhetes: bilhetes,
           liquidados: liquidados, simples: simples, multiplas: multiplas,
           excluidos: excluidos, selecoes: selecoes, selecoesLiquidadas: selLiq };
}

/* Indicadores derivados, sempre a partir das somas do grupo. */
function apMetricas(o) {
  const pago = AP.base === 'net' ? (o.pagoNet || 0) : o.pago;
  const res = pago - o.stake;
  return {
    n: o.n, stake: o.stake, pago: pago, resultado: res,
    roi: o.stake > 0 ? (res / o.stake) * 100 : null,
    freqPagamento: o.n > 0 ? (o.nPagou / o.n) * 100 : null,
    freqLucro: o.n > 0 ? (o.nLucro / o.n) * 100 : null,
    acerto: o.nSel > 0 ? (o.nSelGanhas / o.nSel) * 100 : null
  };
}

/* ------------------------------------------------------------------ UI */
const pct = v => v == null ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
const apostasTxt = n => num(n) + (n === 1 ? ' aposta' : ' apostas');
const sinal = v => v == null ? '' : (v > 0 ? 'pos' : v < 0 ? 'neg' : '');

function apTabela(host, linhas, colunas, chaveOrdem, aoOrdenar, nomeCsv) {
  host.innerHTML = '';
  if (!linhas.length) {
    host.appendChild(el('div', { class: 'card', style: 'color:var(--tx-2);font-size:13.5px' },
      'Nenhum grupo atende aos filtros escolhidos. Tente reduzir o mínimo de apostas ou ampliar o período.'));
    return;
  }
  const st = chaveOrdem;
  const ord = linhas.slice().sort((a, b) => {
    const x = a[st.col], y = b[st.col];
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * st.dir;
    return String(x).localeCompare(String(y), 'pt-BR') * st.dir;
  });

  const wrap = el('div', { class: 'tw' });
  wrap.appendChild(el('div', { class: 'tbar' }, [
    el('div', { style: 'font-size:13px;color:var(--tx-2)' },
      ord.length.toLocaleString('pt-BR') + (ord.length === 1 ? ' linha' : ' linhas')),
    el('button', {
      class: 'btn sm', onclick: () => {
        const cols = colunas.map(c => c.rotulo);
        const dados = ord.map(r => colunas.map(c => {
          const v = r[c.campo];
          return typeof v === 'number' ? String(v).replace('.', ',') : (v == null ? '' : v);
        }));
        const q = s => /[";\n]/.test(String(s)) ? '"' + String(s).replace(/"/g, '""') + '"' : s;
        const txt = [cols.join(';')].concat(dados.map(l => l.map(q).join(';'))).join('\r\n');
        const a = el('a', { href: URL.createObjectURL(new Blob(['﻿' + txt], { type: 'text/csv;charset=utf-8' })),
          download: nomeCsv + '-' + todayIso() + '.csv' });
        document.body.appendChild(a); a.click(); a.remove();
      }
    }, 'Baixar CSV')
  ]));

  const sc = el('div', { class: 'tscroll' });
  const tb = el('table');
  const trh = el('tr');
  colunas.forEach(c => {
    const seta = st.col === c.campo ? el('span', { class: 'ar' }, st.dir > 0 ? ' ▲' : ' ▼') : null;
    trh.appendChild(el('th', {
      style: c.num ? 'text-align:right' : null,
      title: c.ajuda || ('Ordenar por ' + c.rotulo),
      onclick: () => {
        if (st.col === c.campo) st.dir = -st.dir; else { st.col = c.campo; st.dir = -1; }
        aoOrdenar();
      }
    }, [c.rotulo, seta]));
  });
  tb.appendChild(el('thead', {}, trh));

  const corpo = el('tbody');
  ord.slice(0, 1500).forEach(r => {
    const tr = el('tr');
    colunas.forEach(c => {
      const v = r[c.campo];
      let txt, cls = c.num ? 'num' : '';
      if (c.fmt === 'moeda') { txt = money(v); if (c.cor) cls += ' ' + sinal(v); }
      else if (c.fmt === 'pct') { txt = pct(v); if (c.cor) cls += ' ' + sinal(v); }
      else if (c.fmt === 'int') txt = v == null ? '—' : num(v);
      else txt = v == null || v === '' ? '—' : String(v);
      tr.appendChild(el('td', { class: cls.trim() || null, title: c.fmt ? null : String(v == null ? '' : v) }, txt));
    });
    corpo.appendChild(tr);
  });
  tb.appendChild(corpo);
  sc.appendChild(tb);
  wrap.appendChild(sc);
  if (ord.length > 1500) wrap.appendChild(el('div', { class: 'tfoot' },
    el('span', {}, 'Mostrando as 1.500 primeiras linhas. O CSV traz todas.')));
  host.appendChild(wrap);
}

function apLinhasPartidas(d) {
  const out = [];
  d.partidas.forEach(p => {
    if (AP.fEsporte && p.esporteId !== AP.fEsporte) return;
    if (AP.fLiga && p.ligaId !== AP.fLiga) return;
    if (AP.fUsuario && !p.usuarios.has(AP.fUsuario)) return;
    if (p.n < AP.minApostas) return;
    const m = apMetricas(p);
    out.push({
      data: String(p.data).slice(0, 10), campeonato: p.liga, mandante: p.casa, visitante: p.fora,
      partidaId: p.id, apostas: m.n, apostado: m.stake, pago: m.pago,
      resultado: m.resultado, roi: m.roi, freqPagamento: m.freqPagamento, freqLucro: m.freqLucro
    });
  });
  return out;
}

function apLinhasCombos(d) {
  const out = [];
  d.combos.forEach(c => {
    if (AP.fEsporte && c.esporteId !== AP.fEsporte) return;
    if (AP.fLiga && c.ligaId !== AP.fLiga) return;
    if (AP.fMercado && c.mercadoId !== AP.fMercado) return;
    if (AP.fUsuario && c.n > 0 && !c.usuarios.has(AP.fUsuario)) return;
    if (c.n < AP.minApostas) return;
    const m = apMetricas(c);
    out.push({
      campeonato: c.liga, mercado: c.mercado, selecao: c.selecao, linha: c.linha,
      apostas: m.n, apostado: m.stake, pago: m.pago, resultado: m.resultado, roi: m.roi,
      freqPagamento: m.freqPagamento, freqLucro: m.freqLucro,
      selecoes: c.nSel, acerto: m.acerto
    });
  });
  return out;
}

const COLS_PARTIDAS = [
  { campo: 'data', rotulo: 'Data' },
  { campo: 'campeonato', rotulo: 'Campeonato' },
  { campo: 'mandante', rotulo: 'Mandante' },
  { campo: 'visitante', rotulo: 'Visitante' },
  { campo: 'apostas', rotulo: 'Apostas', num: true, fmt: 'int', ajuda: 'Apostas simples liquidadas nesta partida' },
  { campo: 'apostado', rotulo: 'Total apostado', num: true, fmt: 'moeda' },
  { campo: 'pago', rotulo: 'Total pago', num: true, fmt: 'moeda', ajuda: 'Valor creditado na liquidação, já incluída a parte devolvida da aposta' },
  { campo: 'resultado', rotulo: 'Result. jogadores', num: true, fmt: 'moeda', cor: true, ajuda: 'Total pago menos total apostado. Positivo = jogadores ganharam' },
  { campo: 'roi', rotulo: 'ROI', num: true, fmt: 'pct', cor: true },
  { campo: 'freqPagamento', rotulo: 'Freq. pagto', num: true, fmt: 'pct' },
  { campo: 'freqLucro', rotulo: 'Freq. lucro', num: true, fmt: 'pct' },
  { campo: 'partidaId', rotulo: 'ID da partida' }
];

const COLS_COMBOS = [
  { campo: 'campeonato', rotulo: 'Campeonato' },
  { campo: 'mercado', rotulo: 'Mercado' },
  { campo: 'selecao', rotulo: 'Seleção' },
  { campo: 'linha', rotulo: 'Linha' },
  { campo: 'apostas', rotulo: 'Apostas', num: true, fmt: 'int', ajuda: 'Apostas simples liquidadas' },
  { campo: 'apostado', rotulo: 'Total apostado', num: true, fmt: 'moeda' },
  { campo: 'pago', rotulo: 'Total distribuído', num: true, fmt: 'moeda' },
  { campo: 'resultado', rotulo: 'Result. jogadores', num: true, fmt: 'moeda', cor: true },
  { campo: 'roi', rotulo: 'ROI', num: true, fmt: 'pct', cor: true },
  { campo: 'freqPagamento', rotulo: 'Freq. pagto', num: true, fmt: 'pct' },
  { campo: 'freqLucro', rotulo: 'Freq. lucro', num: true, fmt: 'pct' },
  { campo: 'selecoes', rotulo: 'Seleções', num: true, fmt: 'int', ajuda: 'Todas as seleções, inclusive dentro de múltiplas' },
  { campo: 'acerto', rotulo: 'Acerto das seleções', num: true, fmt: 'pct', ajuda: 'Percentual de seleções vencedoras, usando 100% dos bilhetes' }
];

/* --------------------------------------------------------------- a view */
let apUsuarios = null;

async function apNomesUsuarios() {
  if (apUsuarios) return apUsuarios;
  try {
    const r = await apiGetAll('users', { pageSize: AP.PG });
    apUsuarios = r.rows.map(u => ({ id: u.id, nome: u.name || u.username || u.id, papel: u.role }));
  } catch (e) { apUsuarios = []; }
  return apUsuarios;
}

views.apostas = function (host) {
  host.appendChild(el('h1', {}, 'Apostas de futebol'));
  host.appendChild(el('p', { class: 'sub' },
    'Ranking de partidas e comparação por campeonato e mercado, a partir dos bilhetes liquidados. ' +
    'Resultados históricos do período escolhido; não são previsão.'));

  host.appendChild(periodBar(() => { render(); }));

  const painel = el('div', { class: 'card', style: 'margin-bottom:16px' });
  const dias = apDias(S.from, S.to);
  const faltam = dias.filter(d => !AP.cache.has(d)).length;
  painel.appendChild(el('div', { class: 'row', style: 'justify-content:space-between' }, [
    el('div', {}, [
      el('h2', {}, 'Carregar o período'),
      el('p', { style: 'font-size:13px;color:var(--tx-2);margin:6px 0 0' },
        dias.length + (dias.length === 1 ? ' dia selecionado. ' : ' dias selecionados. ') +
        (faltam === 0 ? 'Tudo já carregado nesta sessão.'
          : faltam + (faltam === 1 ? ' dia ainda não foi lido.' : ' dias ainda não foram lidos.') +
            ' Um dia movimentado tem cerca de 4 mil bilhetes e 28 mil seleções, então a leitura leva algum tempo.'))
    ]),
    el('button', { class: 'btn pri', id: 'apBtn', onclick: () => apCarregar() },
      faltam === 0 ? 'Recalcular' : 'Carregar ' + faltam + (faltam === 1 ? ' dia' : ' dias'))
  ]));
  painel.appendChild(el('div', { id: 'apProg', style: 'margin-top:12px;font-size:13px;color:var(--tx-2)' }));
  host.appendChild(painel);

  host.appendChild(el('div', { id: 'apCorpo' }));

  if (AP.dados) apPinta();
  else $('#apCorpo').appendChild(el('div', { class: 'card', style: 'color:var(--tx-2);font-size:13.5px' },
    'Escolha o período e clique em Carregar para montar o painel.'));
};

async function apCarregar() {
  if (AP.carregando) return;            // evita duas cargas ao mesmo tempo
  AP.carregando = true;
  const btn = $('#apBtn');
  const prog = () => $('#apProg') || document.createElement('div');
  const dias = apDias(S.from, S.to);
  if (btn) btn.disabled = true;
  const t0 = Date.now();
  try {
    const carregados = [];
    for (let i = 0; i < dias.length; i++) {
      const d = dias[i];
      const pintaProg = txt => {
        const z = prog(); z.innerHTML = '';
        z.appendChild(el('span', { class: 'spin' }));
        z.appendChild(document.createTextNode(' ' + txt));
      };
      pintaProg('dia ' + (i + 1) + ' de ' + dias.length + ' (' + d + ')…');
      const r = await apCarregaDia(d, (dia, fase, nt, ns) =>
        pintaProg('dia ' + (i + 1) + ' de ' + dias.length + ' (' + dia + ') — ' +
          fase + ': ' + num(fase === 'bilhetes' ? nt : ns)));
      carregados.push(r);
    }
    AP.dados = apJunta(carregados);
    const seg = ((Date.now() - t0) / 1000).toFixed(0);
    const z = prog(); z.innerHTML = '';
    z.appendChild(el('span', { style: 'color:var(--pos)' },
      'Período carregado em ' + seg + ' s: ' + num(AP.dados.bilhetes) + ' bilhetes e ' +
      num(AP.dados.selecoes) + ' seleções.'));
    apPinta();
  } catch (e) {
    const x = explainError(e);
    const html = '<div class="errbox"><b>' + esc(x.title) + '</b><ul>' +
      x.items.map(i => '<li>' + esc(i) + '</li>').join('') + '</ul></div>';
    prog().innerHTML = html;
    const corpo = $('#apCorpo'); if (corpo) corpo.innerHTML = html;
  } finally {
    AP.carregando = false;
    const b2 = $('#apBtn'); if (b2) b2.disabled = false;
  }
}

function apPinta() {
  const host = $('#apCorpo');
  if (!host) return;
  host.innerHTML = '';
  const d = AP.dados;

  /* cobertura: quanto do dinheiro pode ser atribuido a uma partida */
  const dinSimples = (() => { let s = 0; d.partidas.forEach(p => s += p.stake); return s; })();
  const dinTotal = dinSimples + d.mult.stake;
  const cob = dinTotal > 0 ? (dinSimples / dinTotal) * 100 : 0;

  host.appendChild(el('div', { class: 'warnbox', style: 'margin:0 0 16px' },
    'Os valores existem no bilhete, não na seleção. Por isso só os bilhetes de uma única seleção têm o ' +
    'dinheiro atribuído a uma partida ou mercado: são ' + num(d.simples) + ' de ' + num(d.liquidados) +
    ' bilhetes liquidados, ou ' + pct(cob) + ' do valor apostado. Os ' + num(d.multiplas) +
    ' bilhetes com duas ou mais seleções aparecem num bloco à parte, sem rateio, para que nenhum pagamento ' +
    'seja contado em mais de uma partida. A coluna de acerto das seleções, essa sim, usa todos os bilhetes.'));

  /* destaques */
  const linhasP = apLinhasPartidas(d), linhasC = apLinhasCombos(d);
  const topPago = linhasP.slice().sort((a, b) => b.pago - a.pago)[0];
  const comN = linhasC.filter(c => c.apostas >= Math.max(AP.minApostas, 1));
  const topFreq = comN.slice().sort((a, b) => (b.freqLucro || 0) - (a.freqLucro || 0))[0];
  const topRoi = comN.slice().sort((a, b) => (b.roi == null ? -1e9 : b.roi) - (a.roi == null ? -1e9 : a.roi))[0];

  const dest = el('div', { class: 'kpis' });
  dest.appendChild(el('div', { class: 'kpi big' }, [
    el('div', { class: 'k' }, 'Partida que mais distribuiu'),
    el('div', { class: 'v' }, topPago ? money(topPago.pago) : '—'),
    el('div', { class: 'm' }, topPago ? topPago.mandante + ' x ' + topPago.visitante + ' · ' +
      apostasTxt(topPago.apostas) + ' · ' + topPago.data : 'sem dados no período')
  ]));
  dest.appendChild(el('div', { class: 'kpi' }, [
    el('div', { class: 'k' }, 'Maior frequência de lucro'),
    el('div', { class: 'v' }, topFreq ? pct(topFreq.freqLucro) : '—'),
    el('div', { class: 'm' }, topFreq ? topFreq.campeonato + ' · ' + topFreq.mercado +
      (topFreq.selecao ? ' · ' + topFreq.selecao : '') + ' · ' + apostasTxt(topFreq.apostas) : '—')
  ]));
  dest.appendChild(el('div', { class: 'kpi' }, [
    el('div', { class: 'k' }, 'Maior ROI histórico'),
    el('div', { class: 'v ' + (topRoi && topRoi.roi != null ? sinal(topRoi.roi) : '') }, topRoi ? pct(topRoi.roi) : '—'),
    el('div', { class: 'm' }, topRoi ? topRoi.campeonato + ' · ' + topRoi.mercado +
      (topRoi.selecao ? ' · ' + topRoi.selecao : '') + ' · ' + apostasTxt(topRoi.apostas) : '—')
  ]));
  host.appendChild(dest);
  host.appendChild(el('p', { style: 'font-size:12.5px;color:var(--tx-3);margin:-6px 0 16px' },
    'Os destaques respeitam o mínimo de ' + apostasTxt(AP.minApostas) + ' por grupo, para que um ROI alto ' +
    'não venha de uma aposta isolada. Baixe o mínimo se quiser ver os grupos pequenos.'));

  /* filtros */
  const ligas = new Map(), mercados = new Map();
  d.combos.forEach(c => {
    if (AP.fEsporte && c.esporteId !== AP.fEsporte) return;
    ligas.set(c.ligaId, c.liga); mercados.set(c.mercadoId, c.mercado);
  });
  const filtros = el('div', { class: 'card', style: 'margin-bottom:16px' });
  const g = el('div', { class: 'filters' });

  const esportes = new Map();
  d.combos.forEach(c => { if (c.esporteId) esportes.set(c.esporteId, c.esporte); });
  const selEsp = el('select', { class: 'fld' }, el('option', { value: '' }, 'todos os esportes'));
  Array.from(esportes.entries()).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
    .forEach(([id, nome]) => { const o = el('option', { value: id }, nome); if (id === AP.fEsporte) o.selected = true; selEsp.appendChild(o); });
  selEsp.addEventListener('change', () => { AP.fEsporte = selEsp.value; AP.fLiga = ''; apPinta(); });
  g.appendChild(el('div', {}, [el('label', { class: 'lb' }, 'Esporte'), selEsp]));

  const selLiga = el('select', { class: 'fld' }, el('option', { value: '' }, 'todos os campeonatos'));
  Array.from(ligas.entries()).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
    .forEach(([id, nome]) => { const o = el('option', { value: id }, nome); if (id === AP.fLiga) o.selected = true; selLiga.appendChild(o); });
  selLiga.addEventListener('change', () => { AP.fLiga = selLiga.value; apPinta(); });
  g.appendChild(el('div', {}, [el('label', { class: 'lb' }, 'Campeonato'), selLiga]));

  const selMerc = el('select', { class: 'fld' }, el('option', { value: '' }, 'todos os mercados'));
  Array.from(mercados.entries()).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
    .forEach(([id, nome]) => { const o = el('option', { value: id }, nome); if (id === AP.fMercado) o.selected = true; selMerc.appendChild(o); });
  selMerc.addEventListener('change', () => { AP.fMercado = selMerc.value; apPinta(); });
  g.appendChild(el('div', {}, [el('label', { class: 'lb' }, 'Mercado'), selMerc]));

  const inMin = el('input', { class: 'fld', type: 'number', min: '1', value: String(AP.minApostas) });
  inMin.addEventListener('change', () => { AP.minApostas = Math.max(1, Number(inMin.value) || 1); apPinta(); });
  g.appendChild(el('div', {}, [el('label', { class: 'lb' }, 'Mínimo de apostas'), inMin]));

  const atual = AP.fUsuario ? (((apUsuarios || []).find(u => u.id === AP.fUsuario) || {}).nome || '') : '';
  const inUsr = el('input', { class: 'fld', value: atual, placeholder: 'em branco = todos', list: 'apUsrLista' });
  const lista = el('datalist', { id: 'apUsrLista' });
  (apUsuarios || []).slice(0, 1200).forEach(u => lista.appendChild(el('option', { value: u.nome })));
  inUsr.addEventListener('change', () => {
    const t = inUsr.value.trim().toLowerCase();
    if (!t) { AP.fUsuario = ''; apPinta(); return; }
    const achado = (apUsuarios || []).find(u => u.nome.toLowerCase() === t)
      || (apUsuarios || []).find(u => u.nome.toLowerCase().indexOf(t) >= 0);
    AP.fUsuario = achado ? achado.id : '';
    if (!achado) inUsr.value = '';
    apPinta();
  });
  g.appendChild(el('div', {}, [el('label', { class: 'lb' }, 'Cambista'), inUsr, lista]));

  const selBase = el('select', { class: 'fld' });
  [['gross', 'valor creditado (bruto)'], ['net', 'após comissão de prêmio']].forEach(([v, t]) => {
    const o = el('option', { value: v }, t); if (AP.base === v) o.selected = true; selBase.appendChild(o);
  });
  selBase.addEventListener('change', () => { AP.base = selBase.value; apPinta(); });
  g.appendChild(el('div', {}, [el('label', { class: 'lb' }, 'Base do valor pago'), selBase]));

  filtros.appendChild(g);
  const quem = AP.fUsuario
    ? ((apUsuarios || []).find(u => u.id === AP.fUsuario) || {}).nome || AP.fUsuario
    : 'todos os cambistas da Casa';
  filtros.appendChild(el('p', { style: 'font-size:12.5px;color:var(--tx-2);margin:10px 0 0' },
    'Resultado exibido: ' + quem + '. Os valores são do ponto de vista do apostador — ' +
    'resultado positivo significa que os jogadores ganharam e a Casa perdeu.'));
  host.appendChild(filtros);

  /* abas */
  const abas = el('div', { class: 'row', style: 'margin-bottom:14px;gap:7px' });
  [['partidas', 'Ranking de partidas'], ['combos', 'Campeonato e mercado']].forEach(([id, rot]) => {
    abas.appendChild(el('button', {
      class: 'btn' + (AP.aba === id ? ' pri' : ''),
      onclick: () => { AP.aba = id; apPinta(); }
    }, rot));
  });
  host.appendChild(abas);

  const alvo = el('div');
  host.appendChild(alvo);

  if (AP.aba === 'partidas') {
    apTabela(alvo, linhasP, COLS_PARTIDAS, AP.ordem, () => apPinta(), 'ranking-partidas');
    const m = AP.mult;
    const res = m.pago - m.stake;
    const bloco = el('div', { class: 'card', style: 'margin-top:16px' });
    bloco.appendChild(el('h2', {}, 'Bilhetes múltiplos, à parte'));
    bloco.appendChild(el('p', { style: 'font-size:13px;color:var(--tx-2);margin:7px 0 13px' },
      'O pagamento destes bilhetes está registrado no bilhete, não em cada partida. ' +
      'Eles aparecem somados aqui para não atribuir o mesmo pagamento a várias partidas.'));
    const k = el('div', { class: 'kpis' });
    [['Bilhetes', num(m.n), ''], ['Total apostado', money(m.stake), ''],
     ['Total pago', money(m.pago), ''], ['Resultado dos jogadores', money(res), sinal(res)],
     ['ROI', m.stake > 0 ? pct(res / m.stake * 100) : '—', sinal(res)],
     ['Freq. de lucro', m.n ? pct(m.nLucro / m.n * 100) : '—', '']
    ].forEach(([rot, val, cor]) => k.appendChild(el('div', { class: 'kpi' }, [
      el('div', { class: 'k' }, rot), el('div', { class: 'v ' + cor }, val)])));
    bloco.appendChild(k);
    host.appendChild(bloco);
  } else {
    if (AP.fMercado) {
      host.appendChild(el('p', { style: 'font-size:13px;color:var(--tx-2);margin:-4px 0 12px' },
        'Mercado fixado: comparando o desempenho dele entre os campeonatos.'));
    }
    apTabela(alvo, linhasC, COLS_COMBOS, AP.ordem2, () => apPinta(), 'campeonato-mercado');
    host.appendChild(el('div', { class: 'card', style: 'margin-top:16px;font-size:13px;color:var(--tx-2)' },
      'Colunas de dinheiro (apostado, distribuído, resultado, ROI, frequências) vêm só dos ' +
      num(d.simples) + ' bilhetes de uma seleção. As colunas Seleções e Acerto das seleções usam ' +
      'todas as ' + num(d.selecoesLiquidadas) + ' seleções liquidadas do período, inclusive as que estão dentro de múltiplas — ' +
      'por isso são a medida mais robusta para comparar mercados e campeonatos.'));
  }
}
