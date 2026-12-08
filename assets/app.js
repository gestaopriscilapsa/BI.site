/* BI da Casa — painel em tempo real sobre a API de analytics da 01BETS.
   Página 100% estática: tudo roda no navegador, nada é enviado a terceiros.
   O token fica em localStorage e vai só para o endereço da API configurado. */
'use strict';

/* ---------------------------------------------------------------- config */
const LS = 'bi01.cfg.v1';
const DEF_BASE = 'https://01bets.site/api/analytics/v1';
/* A API da 01BETS nao autoriza chamadas vindas deste endereco (CORS), entao a
   pagina fala com o Worker e o Worker fala com a API. Deixe em branco apenas
   se um dia a API passar a liberar a origem desta pagina. */
const DEF_PROXY = 'https://bi-casa-proxy.gestaopriscilapsa.workers.dev';
const MAX_SPAN = 31;          // teto da API, em dias, por consulta
const MAX_PAGES = 25;         // trava de segurança da paginação por cursor

const cfg = {
  token: '', base: DEF_BASE, proxy: DEF_PROXY, remember: true,
  interval: 60, autoOn: true
};

function loadCfg() {
  try {
    const raw = localStorage.getItem(LS);
    if (raw) Object.assign(cfg, JSON.parse(raw));
  } catch (e) { /* localStorage pode estar bloqueado */ }
}
function saveCfg() {
  if (!cfg.remember) { try { localStorage.removeItem(LS); } catch (e) {} return; }
  try { localStorage.setItem(LS, JSON.stringify(cfg)); } catch (e) {}
}
function wipeCfg() {
  try { localStorage.removeItem(LS); } catch (e) {}
}

/* ----------------------------------------------------------------- utils */
const $ = s => document.querySelector(s);
const el = (t, a, kids) => {
  const n = document.createElement(t);
  if (a) for (const k in a) {
    if (k === 'class') n.className = a[k];
    else if (k === 'html') n.innerHTML = a[k];
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), a[k]);
    else if (a[k] != null) n.setAttribute(k, a[k]);
  }
  if (kids != null) (Array.isArray(kids) ? kids : [kids]).forEach(c => {
    if (c == null) return;
    n.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  });
  return n;
};
const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const pad = n => String(n).padStart(2, '0');
const iso = d => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
const parseIso = s => { const p = String(s).split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); };
const addDays = (s, n) => { const d = parseIso(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const todayIso = () => iso(new Date());
const daysBetween = (a, b) => Math.round((parseIso(b) - parseIso(a)) / 86400000);

let CUR = 'BRL';
const money = v => {
  if (v == null || v === '' || isNaN(Number(v))) return '—';
  try {
    return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: CUR, maximumFractionDigits: 2 });
  } catch (e) { return Number(v).toFixed(2); }
};
const num = v => (v == null || v === '' || isNaN(Number(v))) ? '—'
  : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const clock = d => (d || new Date()).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/* Campos que devem ser lidos como dinheiro, pelo nome. */
const MONEY_RE = /(amount|valor|total|stake|prize|premio|prêmio|commission|comiss|net|entries|entrada|outflow|advance|share|balance|saldo|result|bonus|payout|aposta|bet)/i;
const DATEISH_RE = /(^|_)(at|date|data|from|to|createdAt|updatedAt|settledAt|closedAt)$/i;
const isMoneyKey = k => MONEY_RE.test(k) && !/count|qtd|quantity|id$/i.test(k);

/* Detecta o engano mais comum: colar o comando de teste, uma URL ou o
   cabecalho inteiro no lugar do token. */
function tokenParecErrado(t) {
  const v = String(t || '').trim();
  if (!v) return 'Cole o token da API para entrar.';
  if (/^curl\b/i.test(v))
    return 'Isso é o comando curl da "Primeira consulta", não o token. Aquele comando não contém o token: onde apareceria o valor está escrito $ANALYTICS_TOKEN. O token é a sequência que a plataforma mostra uma única vez, ao criar a chave.';
  if (/\$ANALYTICS_TOKEN/i.test(v))
    return 'O texto colado ainda tem $ANALYTICS_TOKEN, que é só um espaço reservado. Cole a sequência que a plataforma mostrou ao criar a chave.';
  if (/bearer/i.test(v))
    return 'Cole apenas o token, sem a palavra Bearer e sem o resto do cabeçalho Authorization.';
  if (/^https?:\/\//i.test(v))
    return 'Isso é um endereço, não o token. O endereço da API já está preenchido no campo de cima.';
  if (/\s/.test(v))
    return 'O token não tem espaços nem quebras de linha. Parece que veio um comando ou uma frase inteira junto. Cole somente a sequência que a plataforma mostrou ao criar a chave.';
  if (v.length < 16)
    return 'Esse token parece curto demais, como se a cópia tivesse vindo pela metade. Confira se copiou a sequência inteira.';
  return null;
}

/* -------------------------------------------------------------- erro HTTP */
class ApiError extends Error {
  constructor(msg, kind, status, body) {
    super(msg); this.kind = kind; this.status = status; this.body = body;
  }
}

function explainError(e) {
  if (e.kind === 'network') {
    return {
      title: 'O navegador não conseguiu falar com a API',
      items: [
        'A causa mais provável é CORS: a API não autoriza chamadas vindas do endereço desta página.',
        'Abra o console do navegador (F12) e veja se aparece a palavra CORS ou Access-Control-Allow-Origin.',
        'Solução: publique o Worker da pasta worker/ e informe o endereço dele em Configuração.',
        'Verifique também se o endereço da API está correto e se você está online.'
      ]
    };
  }
  if (e.status === 401 || e.status === 403) {
    return {
      title: 'Token recusado pela API (' + e.status + ')',
      items: [
        'Confirme se colou o token inteiro, sem espaços nas pontas.',
        'O token aparece uma única vez quando a chave é criada. Se perdeu, crie outra chave.',
        'Verifique se a chave não passou da data de validade ou foi revogada.'
      ]
    };
  }
  if (e.status === 429) {
    return {
      title: 'Limite de chamadas da API atingido (429)',
      items: [
        'A API aceita um número limitado de consultas por minuto e pediu uma pausa.',
        'Espere um ou dois minutos e carregue de novo: o painel desacelera sozinho a cada recusa.',
        'Para períodos longos, carregue menos dias por vez.'
      ]
    };
  }
  if (e.status === 400 || e.status === 422) {
    return {
      title: 'A API recusou os parâmetros (' + e.status + ')',
      items: [
        'Cada consulta cobre no máximo ' + MAX_SPAN + ' dias. Reduza o período.',
        'Confira os nomes dos filtros: eles variam por endpoint.',
        e.body ? 'Resposta da API: ' + String(e.body).slice(0, 300) : null
      ].filter(Boolean)
    };
  }
  if (e.status === 404) {
    return { title: 'Endpoint não encontrado (404)', items: ['Confira o caminho digitado e o endereço base da API.'] };
  }
  if (e.status >= 500) {
    return { title: 'Erro no servidor da API (' + e.status + ')', items: ['Tente novamente em alguns instantes.'] };
  }
  return { title: e.message || 'Falha na consulta', items: e.body ? [String(e.body).slice(0, 300)] : [] };
}

/* ------------------------------------------------------------ cliente API */
function buildUrl(path, params) {
  const root = (cfg.proxy ? cfg.proxy.replace(/\/+$/, '') + '/api/analytics/v1' : cfg.base.replace(/\/+$/, ''));
  const u = new URL(root + '/' + String(path).replace(/^\/+/, ''));
  if (params) for (const k in params) {
    const v = params[k];
    if (v !== '' && v != null) u.searchParams.set(k, v);
  }
  return u.toString();
}

async function apiGet(path, params) {
  const headers = { 'Accept': 'application/json' };
  if (cfg.token) headers['Authorization'] = 'Bearer ' + cfg.token;
  let r;
  const ctrl = new AbortController();
  const corte = setTimeout(() => ctrl.abort(), 45000);
  try {
    r = await fetch(buildUrl(path, params),
      { headers, mode: 'cors', cache: 'no-store', signal: ctrl.signal });
  } catch (err) {
    const abortada = err && err.name === 'AbortError';
    throw new ApiError(abortada ? 'a API não respondeu em 45 segundos' : String(err && err.message || err),
      'network', 0, null);
  } finally {
    clearTimeout(corte);
  }
  const txt = await r.text();
  let json = null;
  try { json = txt ? JSON.parse(txt) : null; } catch (e) { /* resposta não-JSON */ }
  if (!r.ok) {
    const msg = (json && (json.message || json.error)) || ('HTTP ' + r.status);
    throw new ApiError(msg, 'http', r.status, json ? JSON.stringify(json) : txt);
  }
  return json;
}

/* A API embrulha o payload em { data: ... }. Devolve sempre o conteúdo útil. */
function unwrap(res) {
  if (res == null) return null;
  if (Object.prototype.hasOwnProperty.call(res, 'data')) return res.data;
  return res;
}
function asRows(payload) {
  const d = unwrap(payload);
  if (d == null) return [];
  if (Array.isArray(d)) return d;
  if (typeof d === 'object') {
    for (const k of ['items', 'results', 'rows', 'records', 'list']) {
      if (Array.isArray(d[k])) return d[k];
    }
    return [d];
  }
  return [{ valor: d }];
}
function pageInfo(res) {
  const probe = [res, res && res.data, res && res.meta, res && res.pagination, res && res.page]
    .filter(x => x && typeof x === 'object');
  for (const o of probe) {
    if ('hasMore' in o || 'nextCursor' in o) {
      return { hasMore: !!o.hasMore, nextCursor: o.nextCursor || null };
    }
  }
  return { hasMore: false, nextCursor: null };
}

/* Segue o cursor até esgotar (ou bater MAX_PAGES). */
async function apiGetAll(path, params, onProgress) {
  let rows = [], cursor = null, pages = 0, truncated = false;
  while (pages < MAX_PAGES) {
    const p = Object.assign({}, params);
    if (cursor) p.cursor = cursor;
    const res = await apiGet(path, p);
    rows = rows.concat(asRows(res));
    pages++;
    const info = pageInfo(res);
    if (onProgress) onProgress(rows.length, pages);
    if (!info.hasMore || !info.nextCursor) { cursor = null; break; }
    cursor = info.nextCursor;
  }
  if (cursor) truncated = true;
  return { rows: rows, pages: pages, truncated: truncated };
}

/* Quebra períodos acima de 31 dias em janelas que a API aceita. */
function splitRange(from, to) {
  const out = [];
  let a = from;
  while (daysBetween(a, to) >= 0) {
    let b = addDays(a, MAX_SPAN - 1);
    if (daysBetween(b, to) > 0) b = to;
    out.push({ from: a, to: b });
    a = addDays(b, 1);
  }
  return out.length ? out : [{ from: from, to: to }];
}

/* Busca um período de qualquer tamanho, fatiando quando preciso. */
async function apiGetRange(path, from, to, extra, onProgress) {
  const wins = splitRange(from, to);
  let rows = [], truncated = false;
  for (let i = 0; i < wins.length; i++) {
    const w = wins[i];
    const r = await apiGetAll(path, Object.assign({ from: w.from, to: w.to }, extra || {}),
      (n) => onProgress && onProgress(rows.length + n, i + 1, wins.length));
    rows = rows.concat(r.rows);
    if (r.truncated) truncated = true;
  }
  return { rows: rows, windows: wins.length, truncated: truncated };
}

/* ------------------------------------------------- catálogo de endpoints */
const D = { from: 'from', to: 'to' };
const CATALOG = [
  { id: 'context', path: 'context', label: 'Contexto da Casa',
    desc: 'Moeda, fuso horário, datas de ativação das comissões e limites da consulta.',
    dated: false, filters: [] },

  { id: 'summary-caixa', path: 'financial-summary', label: 'Resumo do Caixa',
    desc: 'Entradas, prêmios, comissões, valores em aberto e resultado líquido no período.',
    dated: true, fixed: { basis: 'current_caixa' }, filters: [] },

  { id: 'summary-week', path: 'financial-summary', label: 'Comissões por semana fechada',
    desc: 'Comissões registradas por tipo nas semanas completas do período.',
    dated: true, fixed: { basis: 'recorded_weekly' }, filters: [] },

  { id: 'user-balances', path: 'user-balances', label: 'Resultado por usuário',
    desc: 'Resultado direto por usuário e totais da sua equipe.',
    dated: true, filters: [] },

  { id: 'users', path: 'users', label: 'Usuários e hierarquia',
    desc: 'Usuários da Casa, hierarquia de gerentes e cambistas, configuração de comissões.',
    dated: false, filters: [] },

  { id: 'tickets', path: 'tickets', label: 'Bilhetes',
    desc: 'Bilhetes, valores apostados, prêmios e situação das apostas.',
    dated: true, filters: ['userId', 'status', 'matchId'] },

  { id: 'ticket-selections', path: 'ticket-selections', label: 'Seleções dos bilhetes',
    desc: 'Seleções por esporte, campeonato, partida e mercado.',
    dated: true, filters: ['userId', 'status', 'matchId', 'sport', 'championship', 'market'] },

  { id: 'cash-entries', path: 'cash-entries', label: 'Lançamentos de caixa',
    desc: 'Lançamentos, transferências e adiantamentos.',
    dated: true, filters: ['userId', 'type'] },

  { id: 'commissions', path: 'commissions', label: 'Comissões e participações',
    desc: 'Comissões e participações no lucro registradas, com revisões.',
    dated: true, filters: ['userId', 'kind'] },

  { id: 'closings', path: 'closings', label: 'Fechamentos',
    desc: 'Fechamentos com seus bilhetes e lançamentos.',
    dated: true, filters: ['userId'] },

  { id: 'closing-tickets', path: 'closings/{id}/tickets', label: 'Bilhetes de um fechamento',
    desc: 'Identificadores dos bilhetes registrados em um fechamento.',
    dated: false, pathParams: ['id'], filters: [] },

  { id: 'closing-pending', path: 'closings/{id}/pending-tickets', label: 'Bilhetes pendentes de um fechamento',
    desc: 'Bilhetes ainda em aberto vinculados ao fechamento.',
    dated: false, pathParams: ['id'], filters: [] },

  { id: 'closing-entries', path: 'closings/{id}/cash-entries', label: 'Lançamentos de um fechamento',
    desc: 'Lançamentos de caixa registrados no fechamento.',
    dated: false, pathParams: ['id'], filters: [] },

  { id: 'commission-revisions', path: 'commissions/{kind}/{id}/revisions', label: 'Revisões de uma comissão',
    desc: 'Histórico de revisões de uma comissão ou participação no lucro.',
    dated: false, pathParams: ['kind', 'id'], filters: [] },

  { id: 'manager-memberships', path: 'commissions/MANAGER/{id}/memberships', label: 'Cambistas de um gerente',
    desc: 'Cambistas incluídos no registro de comissão de um gerente.',
    dated: false, pathParams: ['id'], filters: [] },

  { id: 'area-memberships', path: 'commissions/AREA_MANAGER/{id}/memberships', label: 'Gerentes de um gerente de área',
    desc: 'Gerentes incluídos no registro de comissão de um gerente de área.',
    dated: false, pathParams: ['id'], filters: [] }
];
const byId = id => CATALOG.find(c => c.id === id);

/* Campos do resumo do Caixa, na ordem em que fazem sentido ler. */
const SUMMARY_FIELDS = [
  ['entries', 'Entradas', 'money'],
  ['openEntries', 'Entradas em aberto', 'money'],
  ['grossPrizeOutflow', 'Prêmios pagos', 'money'],
  ['approvedAdvances', 'Adiantamentos aprovados', 'money'],
  ['cashierCommissions', 'Comissões de cambista', 'money'],
  ['cambistaProfitShares', 'Participação do cambista', 'money'],
  ['managerCommissions', 'Comissões de gerente', 'money'],
  ['areaManagerCommissions', 'Comissões de gerente de área', 'money'],
  ['partial', 'Parcial', 'money'],
  ['net', 'Resultado líquido', 'money'],
  ['ticketCount', 'Bilhetes', 'int']
];

/* -------------------------------------------------------------- tabelas */
function colsOf(rows) {
  const seen = [];
  rows.slice(0, 200).forEach(r => {
    if (r && typeof r === 'object' && !Array.isArray(r)) {
      Object.keys(r).forEach(k => { if (seen.indexOf(k) < 0) seen.push(k); });
    }
  });
  return seen;
}
function cellOf(v, key) {
  if (v == null) return { text: '—', cls: 'nil' };
  if (typeof v === 'object') {
    const s = JSON.stringify(v);
    return { text: s.length > 90 ? s.slice(0, 90) + '…' : s, cls: 'mono' };
  }
  if (typeof v === 'boolean') return { text: v ? 'sim' : 'não', cls: '' };
  if (typeof v === 'number' || (typeof v === 'string' && v !== '' && !isNaN(Number(v)) && !DATEISH_RE.test(key))) {
    return isMoneyKey(key) ? { text: money(v), cls: 'num' } : { text: num(v), cls: 'num' };
  }
  return { text: String(v), cls: '' };
}

const tState = {};   /* ordenação por tabela */

function renderTable(host, rows, opts) {
  opts = opts || {};
  host.innerHTML = '';
  if (!rows || !rows.length) {
    host.appendChild(el('div', { class: 'card', style: 'color:var(--tx-2);font-size:13.5px' },
      'A consulta não retornou nenhum registro para os filtros escolhidos.'));
    return;
  }
  const key = opts.key || 'tbl';
  const cols = opts.cols || colsOf(rows);
  const st = tState[key] || (tState[key] = { col: null, dir: 1 });

  let data = rows.slice();
  if (st.col != null && cols.indexOf(st.col) >= 0) {
    data.sort((a, b) => {
      const x = a[st.col], y = b[st.col];
      const nx = Number(x), ny = Number(y);
      const bothNum = x !== '' && y !== '' && x != null && y != null && !isNaN(nx) && !isNaN(ny);
      if (bothNum) return (nx - ny) * st.dir;
      return String(x == null ? '' : x).localeCompare(String(y == null ? '' : y), 'pt-BR') * st.dir;
    });
  }

  const wrap = el('div', { class: 'tw' });
  const bar = el('div', { class: 'tbar' });
  bar.appendChild(el('div', { style: 'font-size:13px;color:var(--tx-2)' },
    rows.length.toLocaleString('pt-BR') + (rows.length === 1 ? ' registro' : ' registros')));
  const acts = el('div', { class: 'row', style: 'gap:7px' });
  acts.appendChild(el('button', { class: 'btn sm', onclick: () => downloadCsv(cols, data, key) }, 'Baixar CSV'));
  acts.appendChild(el('button', { class: 'btn sm', onclick: () => showJson(rows) }, 'Ver JSON'));
  bar.appendChild(acts);
  wrap.appendChild(bar);

  const sc = el('div', { class: 'tscroll' });
  const tb = el('table');
  const thead = el('thead');
  const trh = el('tr');
  cols.forEach(c => {
    const arrow = st.col === c ? el('span', { class: 'ar' }, st.dir > 0 ? ' ▲' : ' ▼') : null;
    trh.appendChild(el('th', {
      title: 'Ordenar por ' + c,
      onclick: () => {
        if (st.col === c) st.dir = -st.dir; else { st.col = c; st.dir = 1; }
        renderTable(host, rows, opts);
      }
    }, [c, arrow]));
  });
  thead.appendChild(trh);
  tb.appendChild(thead);

  const tbody = el('tbody');
  data.slice(0, 3000).forEach(r => {
    const tr = el('tr');
    cols.forEach(c => {
      const cell = cellOf(r ? r[c] : null, c);
      tr.appendChild(el('td', { class: cell.cls }, cell.text));
    });
    tbody.appendChild(tr);
  });
  tb.appendChild(tbody);
  sc.appendChild(tb);
  wrap.appendChild(sc);

  const notes = [];
  if (data.length > 3000) notes.push('Mostrando as 3.000 primeiras linhas. O CSV traz tudo.');
  if (opts.windows > 1) notes.push('Período fatiado em ' + opts.windows + ' consultas de até ' + MAX_SPAN + ' dias.');
  if (opts.truncated) notes.push('A paginação parou em ' + MAX_PAGES + ' páginas. Reduza o período para ver o resto.');
  if (notes.length) wrap.appendChild(el('div', { class: 'tfoot' }, el('span', {}, notes.join(' ')))); 

  host.appendChild(wrap);
}

function downloadCsv(cols, rows, name) {
  const q = v => {
    if (v == null) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [cols.join(';')];
  rows.forEach(r => lines.push(cols.map(c => q(r ? r[c] : '')).join(';')));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = el('a', { href: URL.createObjectURL(blob), download: (name || 'consulta') + '-' + todayIso() + '.csv' });
  document.body.appendChild(a); a.click(); a.remove();
}

function showJson(data) {
  const host = $('#jsonBox');
  if (!host) return;
  host.classList.remove('hid');
  host.innerHTML = '';
  host.appendChild(el('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:8px' }, [
    el('h3', {}, 'Resposta em JSON'),
    el('button', { class: 'btn sm', onclick: () => host.classList.add('hid') }, 'Fechar')
  ]));
  host.appendChild(el('pre', { class: 'code mono' }, JSON.stringify(data, null, 2).slice(0, 120000)));
  host.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

/* ---------------------------------------------------------------- estado */
const S = {
  view: 'caixa',
  from: addDays(todayIso(), -6),
  to: todayIso(),
  endpointId: 'tickets',
  filters: {},
  pathParams: {},
  extraKv: [],
  lastAt: null,
  busy: false,
  lastErr: null
};
let autoTimer = null, tickTimer = null, nextAt = 0;

function setGlobalErr(e) {
  const box = $('#globalErr');
  if (!e) { box.classList.add('hid'); box.innerHTML = ''; return; }
  const x = explainError(e);
  box.classList.remove('hid');
  box.innerHTML = '<b>' + esc(x.title) + '</b>' +
    (x.items.length ? '<ul>' + x.items.map(i => '<li>' + esc(i) + '</li>').join('') + '</ul>' : '');
}

/* ------------------------------------------------------- barra de período */
const PRESETS = [
  ['Hoje', () => [todayIso(), todayIso()]],
  ['7 dias', () => [addDays(todayIso(), -6), todayIso()]],
  ['30 dias', () => [addDays(todayIso(), -29), todayIso()]],
  ['Mês atual', () => { const d = new Date(); return [iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))), todayIso()]; }],
  ['Mês passado', () => {
    const d = new Date();
    const a = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
    const b = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0));
    return [iso(a), iso(b)];
  }]
];

function periodBar(onChange) {
  const box = el('div', { class: 'card', style: 'margin-bottom:16px' });
  const r1 = el('div', { class: 'row' });
  PRESETS.forEach(([lbl, fn]) => r1.appendChild(el('button', {
    class: 'btn sm',
    onclick: () => { const [a, b] = fn(); S.from = a; S.to = b; onChange(); }
  }, lbl)));
  box.appendChild(r1);

  const r2 = el('div', { class: 'row', style: 'margin-top:11px' });
  const fi = el('input', { class: 'fld', type: 'date', value: S.from, style: 'max-width:170px' });
  const ti = el('input', { class: 'fld', type: 'date', value: S.to, style: 'max-width:170px' });
  fi.addEventListener('change', () => { if (fi.value) { S.from = fi.value; onChange(); } });
  ti.addEventListener('change', () => { if (ti.value) { S.to = ti.value; onChange(); } });
  r2.appendChild(el('div', {}, [el('label', { class: 'lb' }, 'De'), fi]));
  r2.appendChild(el('div', {}, [el('label', { class: 'lb' }, 'Até'), ti]));

  const span = daysBetween(S.from, S.to) + 1;
  const info = el('div', { style: 'font-size:12.5px;color:var(--tx-2);padding-bottom:7px' },
    span + (span === 1 ? ' dia' : ' dias') + (span > MAX_SPAN
      ? ' — será dividido em ' + splitRange(S.from, S.to).length + ' consultas'
      : ''));
  r2.appendChild(info);
  box.appendChild(r2);
  return box;
}

/* ------------------------------------------------------------- barra live */
function liveBar(onRefresh) {
  const wrap = el('div', { class: 'live' });
  const dot = el('span', { class: 'dot' + (S.busy ? ' live' : (S.lastErr ? ' err' : (cfg.autoOn ? ' live' : ' off'))) });
  wrap.appendChild(dot);
  const lbl = el('span', { id: 'liveLbl' }, S.busy ? 'atualizando…'
    : (S.lastAt ? 'atualizado às ' + clock(S.lastAt) : 'aguardando'));
  wrap.appendChild(lbl);
  const cd = el('span', { id: 'liveCd', class: 'pill' }, '—');
  wrap.appendChild(cd);

  const sel = el('select', { class: 'fld', style: 'width:auto;padding:3px 7px;font-size:12.5px' });
  [[15, '15 s'], [30, '30 s'], [60, '1 min'], [300, '5 min'], [900, '15 min'], [0, 'manual']]
    .forEach(([v, t]) => {
      const o = el('option', { value: v }, t);
      if (Number(cfg.interval) === v && (v !== 0 || !cfg.autoOn)) o.selected = true;
      sel.appendChild(o);
    });
  if (!cfg.autoOn) sel.value = '0';
  sel.addEventListener('change', () => {
    const v = Number(sel.value);
    cfg.autoOn = v > 0;
    if (v > 0) cfg.interval = v;
    saveCfg(); startAuto(onRefresh);
    render();
  });
  wrap.appendChild(sel);
  wrap.appendChild(el('button', { class: 'btn sm', onclick: onRefresh, disabled: S.busy ? '' : null }, 'Atualizar'));
  return wrap;
}

function startAuto(fn) {
  if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  if (!cfg.autoOn || !cfg.interval) {
    const cd = $('#liveCd'); if (cd) cd.textContent = 'manual';
    return;
  }
  nextAt = Date.now() + cfg.interval * 1000;
  autoTimer = setInterval(() => {
    if (document.hidden || S.busy) { nextAt = Date.now() + cfg.interval * 1000; return; }
    nextAt = Date.now() + cfg.interval * 1000;
    fn();
  }, cfg.interval * 1000);
  tickTimer = setInterval(() => {
    const cd = $('#liveCd');
    if (!cd) return;
    const s = Math.max(0, Math.round((nextAt - Date.now()) / 1000));
    cd.textContent = S.busy ? 'em curso' : 'em ' + s + ' s';
  }, 1000);
}

/* ---------------------------------------------------------- gráfico barras */
function barChart(title, items) {
  const box = el('div', { class: 'chart' });
  box.appendChild(el('h2', {}, title));
  const vals = items.map(i => Math.abs(Number(i[1]) || 0));
  const max = Math.max.apply(null, vals.concat([1]));
  const bars = el('div', { class: 'bars' });
  items.forEach(([lbl, v]) => {
    const n = Number(v) || 0;
    const h = Math.max(2, Math.round(Math.abs(n) / max * 140));
    bars.appendChild(el('div', { class: 'bar' }, [
      el('div', { class: 'bv' }, money(n)),
      el('div', { class: 'fill' + (n < 0 ? ' neg' : ''), style: 'height:' + h + 'px' }),
      el('div', { class: 'bl', title: lbl }, lbl)
    ]));
  });
  box.appendChild(bars);
  return box;
}

/* ================================================================ VIEWS */
const views = {};

/* ---- Caixa em tempo real --------------------------------------------- */
views.caixa = async function (host) {
  host.appendChild(el('div', { class: 'top' }, [
    el('div', {}, [el('h1', {}, 'Caixa em tempo real'),
      el('p', { class: 'sub' }, 'Resumo do período com base no Caixa atual.')]),
    liveBar(refresh)
  ]));
  host.appendChild(periodBar(refresh));
  const body = el('div', {}, el('div', { class: 'card' }, [el('span', { class: 'spin' }), ' carregando…']));
  host.appendChild(body);
  host.appendChild(el('div', { id: 'jsonBox', class: 'card hid', style: 'margin-top:16px' }));

  try {
    const res = await apiGet('financial-summary',
      { basis: 'current_caixa', from: S.from, to: S.to });
    const d = unwrap(res);
    const row = Array.isArray(d) ? (d[0] || {}) : (d || {});
    if (row.currency) CUR = row.currency;
    body.innerHTML = '';

    const net = Number(row.net);
    const kp = el('div', { class: 'kpis' });
    kp.appendChild(el('div', { class: 'kpi big' }, [
      el('div', { class: 'k' }, 'Resultado líquido'),
      el('div', { class: 'v ' + (net > 0 ? 'pos' : net < 0 ? 'neg' : '') }, money(row.net)),
      el('div', { class: 'm' }, S.from + ' a ' + S.to)
    ]));
    SUMMARY_FIELDS.forEach(([k, lbl, kind]) => {
      if (k === 'net') return;
      if (!(k in row)) return;
      kp.appendChild(el('div', { class: 'kpi' }, [
        el('div', { class: 'k' }, lbl),
        el('div', { class: 'v' }, kind === 'int' ? num(row[k]) : money(row[k]))
      ]));
    });
    body.appendChild(kp);

    const comp = [
      ['Entradas', row.entries], ['Prêmios', row.grossPrizeOutflow],
      ['Com. cambista', row.cashierCommissions], ['Part. cambista', row.cambistaProfitShares],
      ['Com. gerente', row.managerCommissions], ['Com. ger. área', row.areaManagerCommissions],
      ['Adiantamentos', row.approvedAdvances]
    ].filter(x => x[1] != null && Number(x[1]) !== 0);
    if (comp.length) body.appendChild(barChart('Composição do período', comp));

    const extra = Object.keys(row).filter(k =>
      !SUMMARY_FIELDS.some(f => f[0] === k) && ['from', 'to', 'currency'].indexOf(k) < 0);
    if (extra.length) {
      body.appendChild(el('h2', { style: 'margin:18px 0 10px' }, 'Outros campos retornados'));
      const t = el('div', {}); body.appendChild(t);
      renderTable(t, [row], { cols: extra, key: 'caixa-extra' });
    }

    body.appendChild(el('div', { class: 'row', style: 'margin-top:16px' }, [
      el('button', { class: 'btn', onclick: () => dailySeries(body) }, 'Montar série diária'),
      el('button', { class: 'btn', onclick: () => showJson(res) }, 'Ver JSON'),
      el('span', { style: 'font-size:12.5px;color:var(--tx-3)' },
        'A série diária faz uma consulta por dia do período.')
    ]));
    S.lastErr = null;
  } catch (e) {
    S.lastErr = e;
    body.innerHTML = '';
    const x = explainError(e);
    body.appendChild(el('div', { class: 'errbox', html: '<b>' + esc(x.title) + '</b><ul>' +
      x.items.map(i => '<li>' + esc(i) + '</li>').join('') + '</ul>' }));
  }
};

async function dailySeries(host) {
  const days = daysBetween(S.from, S.to) + 1;
  if (days > 31) {
    alert('A série diária é limitada a 31 dias para não exceder os limites da API. Reduza o período.');
    return;
  }
  const slot = el('div', { class: 'card', style: 'margin-top:14px' },
    [el('span', { class: 'spin' }), ' montando série de ' + days + ' dias…']);
  host.appendChild(slot);
  const list = [];
  for (let i = 0; i < days; i++) list.push(addDays(S.from, i));
  const out = [];
  for (let i = 0; i < list.length; i += 4) {
    const batch = list.slice(i, i + 4);
    const got = await Promise.all(batch.map(async d => {
      try {
        const r = unwrap(await apiGet('financial-summary', { basis: 'current_caixa', from: d, to: d }));
        const row = Array.isArray(r) ? (r[0] || {}) : (r || {});
        return { dia: d, net: row.net, entradas: row.entries, premios: row.grossPrizeOutflow, bilhetes: row.ticketCount };
      } catch (e) { return { dia: d, net: null, erro: 'falhou' }; }
    }));
    out.push.apply(out, got);
    slot.innerHTML = '';
    slot.appendChild(el('span', { class: 'spin' }));
    slot.appendChild(document.createTextNode(' ' + out.length + ' de ' + days + ' dias…'));
  }
  slot.innerHTML = '';
  slot.appendChild(barChart('Resultado líquido por dia',
    out.map(r => [r.dia.slice(8) + '/' + r.dia.slice(5, 7), r.net])));
  const t = el('div', { style: 'margin-top:14px' });
  slot.appendChild(t);
  renderTable(t, out, { key: 'serie-diaria' });
}

/* ---- Comissões por semana fechada ------------------------------------ */
views.semanal = async function (host) {
  host.appendChild(el('div', { class: 'top' }, [
    el('div', {}, [el('h1', {}, 'Comissões por semana fechada'),
      el('p', { class: 'sub' }, 'Comissões registradas por tipo nas semanas completas do período.')]),
    liveBar(refresh)
  ]));
  host.appendChild(periodBar(refresh));
  const body = el('div', {}, el('div', { class: 'card' }, [el('span', { class: 'spin' }), ' carregando…']));
  host.appendChild(body);
  host.appendChild(el('div', { id: 'jsonBox', class: 'card hid', style: 'margin-top:16px' }));
  try {
    const r = await apiGetRange('financial-summary', S.from, S.to, { basis: 'recorded_weekly' });
    body.innerHTML = '';
    const rows = r.rows;
    if (rows.length && rows[0].currency) CUR = rows[0].currency;
    const sum = k => rows.reduce((a, x) => a + (Number(x[k]) || 0), 0);
    const kp = el('div', { class: 'kpis' });
    [['cashierCommissions', 'Comissões de cambista'], ['cambistaProfitShares', 'Participação do cambista'],
     ['managerCommissions', 'Comissões de gerente'], ['areaManagerCommissions', 'Comissões de gerente de área']]
      .forEach(([k, lbl]) => {
        if (!rows.some(x => k in x)) return;
        kp.appendChild(el('div', { class: 'kpi' }, [
          el('div', { class: 'k' }, lbl), el('div', { class: 'v' }, money(sum(k)))]));
      });
    if (kp.children.length) body.appendChild(kp);
    const t = el('div', {}); body.appendChild(t);
    renderTable(t, rows, { key: 'semanal', windows: r.windows, truncated: r.truncated });
    S.lastErr = null;
  } catch (e) {
    S.lastErr = e; body.innerHTML = '';
    const x = explainError(e);
    body.appendChild(el('div', { class: 'errbox', html: '<b>' + esc(x.title) + '</b><ul>' +
      x.items.map(i => '<li>' + esc(i) + '</li>').join('') + '</ul>' }));
  }
};

/* ---- Resultado por usuário ------------------------------------------- */
views.saldos = async function (host) {
  host.appendChild(el('div', { class: 'top' }, [
    el('div', {}, [el('h1', {}, 'Resultado por usuário'),
      el('p', { class: 'sub' }, 'Resultado direto por cambista, gerente e totais da equipe.')]),
    liveBar(refresh)
  ]));
  host.appendChild(periodBar(refresh));
  const body = el('div', {}, el('div', { class: 'card' }, [el('span', { class: 'spin' }), ' carregando…']));
  host.appendChild(body);
  host.appendChild(el('div', { id: 'jsonBox', class: 'card hid', style: 'margin-top:16px' }));
  try {
    const r = await apiGetRange('user-balances', S.from, S.to, null);
    body.innerHTML = '';
    const rows = r.rows;
    const nameKey = ['name', 'userName', 'username', 'login', 'nome'].find(k => rows.some(x => x && x[k] != null));
    const valKey = ['net', 'result', 'balance', 'total', 'saldo'].find(k => rows.some(x => x && x[k] != null));
    if (nameKey && valKey) {
      const top = rows.slice().sort((a, b) => Math.abs(Number(b[valKey]) || 0) - Math.abs(Number(a[valKey]) || 0)).slice(0, 8);
      body.appendChild(barChart('Maiores resultados do período', top.map(x => [String(x[nameKey]), x[valKey]])));
    }
    const t = el('div', {}); body.appendChild(t);
    renderTable(t, rows, { key: 'saldos', windows: r.windows, truncated: r.truncated });
    S.lastErr = null;
  } catch (e) {
    S.lastErr = e; body.innerHTML = '';
    const x = explainError(e);
    body.appendChild(el('div', { class: 'errbox', html: '<b>' + esc(x.title) + '</b><ul>' +
      x.items.map(i => '<li>' + esc(i) + '</li>').join('') + '</ul>' }));
  }
};

/* ---- Console de endpoints -------------------------------------------- */
views.console = function (host) {
  const ep = byId(S.endpointId) || CATALOG[0];
  host.appendChild(el('div', { class: 'top' }, [
    el('div', {}, [el('h1', {}, 'Console de endpoints'),
      el('p', { class: 'sub' }, 'Todos os dados que a API oferece, em tabela, com filtros e exportação.')]),
    liveBar(() => runConsole())
  ]));

  const search = el('input', { class: 'fld', placeholder: 'filtrar endpoints…', style: 'max-width:280px;margin-bottom:12px' });
  host.appendChild(search);
  const cat = el('div', { class: 'cat', style: 'margin-bottom:18px' });
  function paintCat() {
    cat.innerHTML = '';
    const q = search.value.trim().toLowerCase();
    CATALOG.filter(c => !q || (c.label + ' ' + c.path + ' ' + c.desc).toLowerCase().indexOf(q) >= 0)
      .forEach(c => {
        cat.appendChild(el('button', {
          style: c.id === S.endpointId ? 'border-color:var(--accent)' : null,
          onclick: () => { S.endpointId = c.id; S.filters = {}; S.pathParams = {}; render(); }
        }, [
          el('div', { class: 'p' }, '/' + c.path),
          el('div', { style: 'font-weight:500;margin-bottom:4px;font-size:13.5px' }, c.label),
          el('div', { class: 'd' }, c.desc)
        ]));
      });
  }
  search.addEventListener('input', paintCat);
  paintCat();
  host.appendChild(cat);

  const panel = el('div', { class: 'card' });
  panel.appendChild(el('h2', {}, ep.label));
  panel.appendChild(el('div', { class: 'mono', style: 'color:var(--tx-2);margin:4px 0 14px' }, '/' + ep.path));

  if (ep.pathParams && ep.pathParams.length) {
    const g = el('div', { class: 'filters' });
    ep.pathParams.forEach(p => {
      const i = el('input', { class: 'fld', value: S.pathParams[p] || '', placeholder: p });
      i.addEventListener('input', () => { S.pathParams[p] = i.value.trim(); });
      g.appendChild(el('div', {}, [el('label', { class: 'lb' }, p + ' (obrigatório)'), i]));
    });
    panel.appendChild(g);
  }
  if (ep.filters && ep.filters.length) {
    const g = el('div', { class: 'filters' });
    ep.filters.forEach(f => {
      const i = el('input', { class: 'fld', value: S.filters[f] || '', placeholder: 'em branco = todos' });
      i.addEventListener('input', () => { S.filters[f] = i.value.trim(); });
      g.appendChild(el('div', {}, [el('label', { class: 'lb' }, f), i]));
    });
    panel.appendChild(g);
    panel.appendChild(el('p', { style: 'font-size:12px;color:var(--tx-3);margin:0 0 12px' },
      'Os nomes dos filtros variam por Casa. Se um deles for recusado, deixe em branco e confira a resposta em JSON.'));
  }

  const kvBox = el('div', { style: 'margin-bottom:12px' });
  function paintKv() {
    kvBox.innerHTML = '';
    kvBox.appendChild(el('label', { class: 'lb' }, 'Parâmetros adicionais'));
    S.extraKv.forEach((kv, idx) => {
      const k = el('input', { class: 'fld', value: kv.k, placeholder: 'nome' });
      const v = el('input', { class: 'fld', value: kv.v, placeholder: 'valor' });
      k.addEventListener('input', () => kv.k = k.value.trim());
      v.addEventListener('input', () => kv.v = v.value.trim());
      kvBox.appendChild(el('div', { class: 'kvrow' }, [k, v,
        el('button', { class: 'btn sm gho', onclick: () => { S.extraKv.splice(idx, 1); paintKv(); } }, 'remover')]));
    });
    kvBox.appendChild(el('button', { class: 'btn sm', onclick: () => { S.extraKv.push({ k: '', v: '' }); paintKv(); } },
      'adicionar parâmetro'));
  }
  paintKv();
  panel.appendChild(kvBox);
  host.appendChild(panel);

  if (ep.dated) host.appendChild(periodBar(() => render()));

  const actions = el('div', { class: 'row', style: 'margin:14px 0' }, [
    el('button', { class: 'btn pri', onclick: () => runConsole() }, 'Executar consulta'),
    el('button', { class: 'btn', onclick: () => { S.view = 'pq'; render(); } }, 'Gerar Power Query disso')
  ]);
  host.appendChild(actions);

  const out = el('div', { id: 'consoleOut' });
  host.appendChild(out);
  host.appendChild(el('div', { id: 'jsonBox', class: 'card hid', style: 'margin-top:16px' }));
};

function resolvePath(ep) {
  let p = ep.path;
  (ep.pathParams || []).forEach(k => { p = p.replace('{' + k + '}', encodeURIComponent(S.pathParams[k] || '')); });
  return p;
}
function consoleParams(ep) {
  const p = Object.assign({}, ep.fixed || {});
  (ep.filters || []).forEach(f => { if (S.filters[f]) p[f] = S.filters[f]; });
  S.extraKv.forEach(kv => { if (kv.k) p[kv.k] = kv.v; });
  return p;
}

async function runConsole() {
  const ep = byId(S.endpointId);
  const out = $('#consoleOut');
  if (!ep || !out) return;
  const missing = (ep.pathParams || []).filter(k => !S.pathParams[k]);
  if (missing.length) {
    out.innerHTML = '';
    out.appendChild(el('div', { class: 'errbox' }, 'Informe antes: ' + missing.join(', ') + '.'));
    return;
  }
  out.innerHTML = '';
  out.appendChild(el('div', { class: 'card' }, [el('span', { class: 'spin' }), ' consultando…']));
  S.busy = true;
  try {
    const path = resolvePath(ep);
    const params = consoleParams(ep);
    let rows, windows = 1, truncated = false, raw;
    if (ep.dated) {
      const r = await apiGetRange(path, S.from, S.to, params);
      rows = r.rows; windows = r.windows; truncated = r.truncated;
    } else {
      raw = await apiGet(path, params);
      const r = pageInfo(raw);
      if (r.hasMore) {
        const all = await apiGetAll(path, params);
        rows = all.rows; truncated = all.truncated;
      } else rows = asRows(raw);
    }
    if (rows.length && rows[0] && rows[0].currency) CUR = rows[0].currency;
    out.innerHTML = '';
    renderTable(out, rows, { key: ep.id, windows: windows, truncated: truncated });
    S.lastAt = new Date(); S.lastErr = null;
  } catch (e) {
    S.lastErr = e;
    out.innerHTML = '';
    const x = explainError(e);
    out.appendChild(el('div', { class: 'errbox', html: '<b>' + esc(x.title) + '</b><ul>' +
      x.items.map(i => '<li>' + esc(i) + '</li>').join('') + '</ul>' }));
  } finally { S.busy = false; }
}

/* ---- Caminho livre ---------------------------------------------------- */
views.livre = function (host) {
  host.appendChild(el('h1', {}, 'Caminho livre'));
  host.appendChild(el('p', { class: 'sub' },
    'Digite qualquer caminho da API. Útil para endpoints novos ou parâmetros que esta página ainda não conhece.'));
  const card = el('div', { class: 'card' });
  const i = el('input', { class: 'fld mono', value: 'financial-summary?basis=current_caixa&from=' + S.from + '&to=' + S.to });
  card.appendChild(el('label', { class: 'lb' }, 'Caminho depois de ' + cfg.base));
  card.appendChild(i);
  const out = el('div', { style: 'margin-top:14px' });
  card.appendChild(el('div', { class: 'row', style: 'margin-top:12px' }, [
    el('button', {
      class: 'btn pri', onclick: async () => {
        out.innerHTML = '';
        out.appendChild(el('div', {}, [el('span', { class: 'spin' }), ' consultando…']));
        const v = i.value.trim().replace(/^\/+/, '');
        const qi = v.indexOf('?');
        const path = qi < 0 ? v : v.slice(0, qi);
        const params = {};
        if (qi >= 0) new URLSearchParams(v.slice(qi + 1)).forEach((val, k) => params[k] = val);
        try {
          const res = await apiGet(path, params);
          out.innerHTML = '';
          const rows = asRows(res);
          renderTable(out, rows, { key: 'livre' });
          out.appendChild(el('pre', { class: 'code mono', style: 'margin-top:14px' },
            JSON.stringify(res, null, 2).slice(0, 60000)));
        } catch (e) {
          out.innerHTML = '';
          const x = explainError(e);
          out.appendChild(el('div', { class: 'errbox', html: '<b>' + esc(x.title) + '</b><ul>' +
            x.items.map(c => '<li>' + esc(c) + '</li>').join('') + '</ul>' }));
        }
      }
    }, 'Consultar'),
    el('span', { class: 'mono', style: 'font-size:12px;color:var(--tx-3)' }, 'GET apenas')
  ]));
  card.appendChild(out);
  host.appendChild(card);
};

/* ---- Gerador de Power Query ------------------------------------------ */
function houseRoot() {
  try { const u = new URL(cfg.base); return u.origin; } catch (e) { return 'https://01bets.site'; }
}
function apiPrefix() {
  try { const u = new URL(cfg.base); return u.pathname.replace(/^\/+|\/+$/g, ''); }
  catch (e) { return 'api/analytics/v1'; }
}

function buildM(ep, params, from, to) {
  const qs = Object.keys(params).filter(k => params[k] !== '' && params[k] != null)
    .map(k => '        ' + k + ' = "' + String(params[k]).replace(/"/g, '""') + '"');
  const fixedQ = qs.length ? qs.join(',\n') : null;
  const days = daysBetween(from, to);
  const path = apiPrefix() + '/' + resolvePathFor(ep);

  const L = [];
  L.push('// Consulta gerada pelo BI da Casa — ' + ep.label);
  L.push('// Cole em: Transformar dados > Nova fonte > Consulta em Branco > Editor Avançado.');
  L.push('// As credenciais NAO ficam neste codigo. O Power BI vai pedir usuario e senha');
  L.push('// (autenticacao Basica, no nivel do dominio) na primeira execucao.');
  L.push('let');
  L.push('    HouseUrl   = "' + houseRoot() + '",');
  L.push('    Endpoint   = "' + path + '",');
  L.push('');
  if (ep.dated) {
    L.push('    // Periodo. Ajuste aqui, ou troque por parametros do Power BI.');
    L.push('    EndDate    = Date.From(DateTimeZone.RemoveZone(DateTimeZone.UtcNow())),');
    L.push('    StartDate  = Date.AddDays(EndDate, -' + days + '),');
    L.push('');
    L.push('    // A API cobre no maximo ' + MAX_SPAN + ' dias por consulta: o periodo e fatiado.');
    L.push('    Windows = List.Generate(');
    L.push('        () => [s = StartDate, e = List.Min({Date.AddDays(StartDate, ' + (MAX_SPAN - 1) + '), EndDate})],');
    L.push('        each [s] <= EndDate,');
    L.push('        each [s = Date.AddDays([e], 1), e = List.Min({Date.AddDays([e], ' + MAX_SPAN + '), EndDate})],');
    L.push('        each [ from = Date.ToText([s], "yyyy-MM-dd", "en-US"),');
    L.push('               to   = Date.ToText([e], "yyyy-MM-dd", "en-US") ]');
    L.push('    ),');
    L.push('');
  }
  L.push('    BaseQuery  = [' + (fixedQ ? '' : ']') );
  if (fixedQ) { L.push(fixedQ); L.push('    ],'); } else { L[L.length - 1] = '    BaseQuery  = [],'; }
  L.push('');
  L.push('    // Helpers: a API embrulha o payload em "data" e pagina por cursor.');
  L.push('    Unwrap  = (r) => if Value.Is(r, type record) and Record.HasFields(r, "data") then r[data] else r,');
  L.push('    RowsOf  = (r) => let d = Unwrap(r) in');
  L.push('        if Value.Is(d, type list) then d');
  L.push('        else if Value.Is(d, type record) then');
  L.push('            (if Record.HasFields(d, "items") then d[items] else {d})');
  L.push('        else {d},');
  L.push('    NextOf  = (r) => let');
  L.push('            d  = Unwrap(r),');
  L.push('            c1 = if Value.Is(r, type record) and Record.HasFields(r, "nextCursor") then r[nextCursor] else null,');
  L.push('            c2 = if Value.Is(d, type record) and Record.HasFields(d, "nextCursor") then d[nextCursor] else null');
  L.push('        in if c1 <> null then c1 else c2,');
  L.push('');
  L.push('    GetPage = (q as record, cur as nullable text) as record =>');
  L.push('        let');
  L.push('            full = Record.Combine({q, if cur = null then [] else [cursor = cur]}),');
  L.push('            resp = Json.Document(Web.Contents(HouseUrl, [RelativePath = Endpoint, Query = full]))');
  L.push('        in');
  L.push('            [ rows = RowsOf(resp), next = NextOf(resp) ],');
  L.push('');
  L.push('    FetchAll = (q as record) as list =>');
  L.push('        let');
  L.push('            pages = List.Generate(');
  L.push('                () => [p = GetPage(q, null)],');
  L.push('                each _ <> null,');
  L.push('                each if [p][next] = null then null else [p = GetPage(q, [p][next])],');
  L.push('                each [p][rows]');
  L.push('            )');
  L.push('        in');
  L.push('            List.Combine(pages),');
  L.push('');
  if (ep.dated) {
    L.push('    AllRows = List.Combine(List.Transform(Windows, each FetchAll(Record.Combine({BaseQuery, _})))),');
  } else {
    L.push('    AllRows = FetchAll(BaseQuery),');
  }
  L.push('');
  L.push('    AsTable = Table.FromList(AllRows, Splitter.SplitByNothing(), {"rec"}, null, ExtraValues.Error),');
  L.push('    Fields  = List.Distinct(List.Combine(List.Transform(AllRows,');
  L.push('                  each if Value.Is(_, type record) then Record.FieldNames(_) else {}))),');
  L.push('    Result  = if List.IsEmpty(AllRows) then AsTable');
  L.push('              else Table.ExpandRecordColumn(AsTable, "rec", Fields, Fields)');
  if (ep.path === 'financial-summary') {
    L[L.length - 1] = L[L.length - 1] + ',';
    L.push('    Wanted  = {');
    const t = SUMMARY_FIELDS.map(([k, , kind]) =>
      '        {"' + k + '", ' + (kind === 'int' ? 'Int64.Type' : 'type number') + '}');
    L.push(t.join(',\n') + ',');
    L.push('        {"from", type date}, {"to", type date}, {"currency", type text}');
    L.push('    },');
    L.push('    // Tipa apenas as colunas que a resposta realmente trouxe.');
    L.push('    Present = List.Select(Wanted, each List.Contains(Table.ColumnNames(Result), _{0})),');
    L.push('    Typed   = Table.TransformColumnTypes(Result, Present, "en-US")');
    L.push('in');
    L.push('    Typed');
  } else {
    L.push('in');
    L.push('    Result');
  }
  return L.join('\n');
}
function resolvePathFor(ep) {
  let p = ep.path;
  (ep.pathParams || []).forEach(k => { p = p.replace('{' + k + '}', S.pathParams[k] || ('{' + k + '}')); });
  return p;
}

views.pq = function (host) {
  host.appendChild(el('h1', {}, 'Gerador de Power Query'));
  host.appendChild(el('p', { class: 'sub' },
    'Escolha um endpoint e copie o código M. Já vem com paginação por cursor e fatiamento de período de ' + MAX_SPAN + ' dias.'));

  const card = el('div', { class: 'card', style: 'margin-bottom:16px' });
  const sel = el('select', { class: 'fld', style: 'max-width:420px' });
  CATALOG.forEach(c => {
    const o = el('option', { value: c.id }, c.label + '  (/' + c.path + ')');
    if (c.id === S.endpointId) o.selected = true;
    sel.appendChild(o);
  });
  card.appendChild(el('label', { class: 'lb' }, 'Endpoint'));
  card.appendChild(sel);
  host.appendChild(card);

  const out = el('div');
  host.appendChild(out);

  function paint() {
    const ep = byId(sel.value) || CATALOG[0];
    S.endpointId = ep.id;
    const code = buildM(ep, consoleParams(ep), S.from, S.to);
    out.innerHTML = '';
    const box = el('div', { class: 'card' });
    box.appendChild(el('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:11px' }, [
      el('h2', {}, ep.label),
      el('div', { class: 'row', style: 'gap:7px' }, [
        el('button', {
          class: 'btn pri sm', onclick: (ev) => {
            navigator.clipboard.writeText(code).then(
              () => { ev.target.textContent = 'copiado'; setTimeout(() => ev.target.textContent = 'Copiar código', 1800); },
              () => { ev.target.textContent = 'falhou'; });
          }
        }, 'Copiar código'),
        el('button', {
          class: 'btn sm', onclick: () => {
            const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
            const a = el('a', { href: URL.createObjectURL(blob), download: ep.id + '.pq' });
            document.body.appendChild(a); a.click(); a.remove();
          }
        }, 'Baixar .pq')
      ])
    ]));
    box.appendChild(el('pre', { class: 'code mono' }, code));
    box.appendChild(el('p', { style: 'font-size:12.5px;color:var(--tx-2);margin:12px 0 0' },
      'No Power BI, escolha autenticação Básica no nível do domínio ' + houseRoot() +
      ' e informe o usuário e a senha que a plataforma mostrou quando você criou a chave. ' +
      'Publicado no serviço, o limite é de 8 atualizações por dia no Pro e 48 no Premium.'));
    out.appendChild(box);
  }
  sel.addEventListener('change', paint);
  paint();
};

/* ---- Perguntas para o MCP -------------------------------------------- */
const MCP_Q = [
  'Qual foi o resultado do Caixa na última semana? Mostre entradas, prêmios, comissões e o total apostado.',
  'Qual cambista teve mais bilhetes no Caixa este mês? Quanto foi o resultado dele?',
  'Quais partidas apareceram em mais bilhetes emitidos nos últimos 7 dias?',
  'Quais comissões foram registradas na última semana fechada? Separe os valores por tipo.',
  'Quais lançamentos fazem parte do último fechamento deste cambista?',
  'Compare o resultado dos meus gerentes nos últimos 30 dias e aponte quem caiu em relação ao mês anterior.',
  'Liste os bilhetes em aberto com maior prêmio potencial agora.',
  'Em quais esportes a Casa está perdendo dinheiro neste mês?'
];
views.mcp = function (host) {
  host.appendChild(el('h1', {}, 'Perguntas para o MCP'));
  host.appendChild(el('p', { class: 'sub' },
    'O MCP responde em texto, no seu assistente de IA. Esta página responde em tabela. ' +
    'São portas diferentes para os mesmos dados — use o MCP para investigar, a página para acompanhar.'));
  const card = el('div', { class: 'card', style: 'margin-bottom:16px' });
  card.appendChild(el('h2', {}, 'Como conectar'));
  card.appendChild(el('p', { style: 'font-size:13.5px;color:var(--tx-2);margin:8px 0 10px' },
    'Adicione o endereço abaixo como conexão MCP no seu assistente, autorize no navegador com uma conta ' +
    'que possa gerenciar integrações de dados, e faça a primeira pergunta.'));
  card.appendChild(el('div', { class: 'row' }, [
    el('code', { class: 'mono', style: 'background:var(--surface-2);border:1px solid var(--line);border-radius:6px;padding:7px 11px' },
      houseRoot() + '/mcp'),
    el('button', {
      class: 'btn sm', onclick: (ev) => {
        navigator.clipboard.writeText(houseRoot() + '/mcp').then(() => {
          ev.target.textContent = 'copiado'; setTimeout(() => ev.target.textContent = 'Copiar', 1600);
        });
      }
    }, 'Copiar')
  ]));
  host.appendChild(card);

  host.appendChild(el('h2', { style: 'margin-bottom:11px' }, 'Perguntas que funcionam bem'));
  const ul = el('ul', { class: 'qlist' });
  MCP_Q.forEach(q => ul.appendChild(el('li', {}, [
    el('span', {}, q),
    el('button', {
      class: 'btn sm', onclick: (ev) => {
        navigator.clipboard.writeText(q).then(() => {
          ev.target.textContent = 'copiado'; setTimeout(() => ev.target.textContent = 'Copiar', 1600);
        });
      }
    }, 'Copiar')
  ])));
  host.appendChild(ul);
  host.appendChild(el('div', { class: 'card', style: 'margin-top:16px;font-size:13px;color:var(--tx-2)' },
    'Cada consulta financeira do MCP cobre até ' + MAX_SPAN + ' dias. Para períodos maiores, peça a análise por intervalos.'));
};

/* ---- Configuração ----------------------------------------------------- */
views.cfg = function (host) {
  host.appendChild(el('h1', {}, 'Configuração'));
  host.appendChild(el('p', { class: 'sub' }, 'Nada daqui sai do seu navegador.'));
  const card = el('div', { class: 'card' });

  const base = el('input', { class: 'fld mono', value: cfg.base });
  card.appendChild(el('label', { class: 'lb' }, 'Endereço da API'));
  card.appendChild(base);

  const proxy = el('input', { class: 'fld mono', value: cfg.proxy, placeholder: 'em branco = chamada direta' });
  card.appendChild(el('label', { class: 'lb', style: 'margin-top:13px' }, 'Intermediário (Worker)'));
  card.appendChild(proxy);

  const tok = el('input', { class: 'fld mono', type: 'password', value: cfg.token, autocomplete: 'off' });
  card.appendChild(el('label', { class: 'lb', style: 'margin-top:13px' }, 'Token da API'));
  card.appendChild(tok);

  const rem = el('input', { type: 'checkbox' });
  rem.checked = !!cfg.remember;
  card.appendChild(el('label', { style: 'display:flex;gap:7px;align-items:center;margin-top:14px;font-size:13.5px;cursor:pointer' },
    [rem, 'Lembrar neste navegador']));

  card.appendChild(el('div', { class: 'row', style: 'margin-top:16px' }, [
    el('button', {
      class: 'btn pri', onclick: () => {
        cfg.base = base.value.trim() || DEF_BASE;
        cfg.proxy = proxy.value.trim();
        cfg.token = tok.value.trim();
        cfg.remember = rem.checked;
        saveCfg();
        setGlobalErr(null);
        S.view = 'caixa'; render();
      }
    }, 'Salvar'),
    el('button', {
      class: 'btn', onclick: async (ev) => {
        const b = ev.target; b.disabled = true; b.textContent = 'testando…';
        const old = { base: cfg.base, proxy: cfg.proxy, token: cfg.token };
        cfg.base = base.value.trim() || DEF_BASE; cfg.proxy = proxy.value.trim(); cfg.token = tok.value.trim();
        const slot = $('#cfgTest'); slot.className = ''; slot.innerHTML = '';
        try {
          const r = unwrap(await apiGet('context'));
          slot.className = 'okbox';
          slot.textContent = 'Conexão funcionando. Moeda ' + (r && r.currency || '?') +
            ', fuso ' + (r && (r.timezone || r.timeZone) || '?') + '.';
        } catch (e) {
          const x = explainError(e);
          slot.className = 'errbox';
          slot.innerHTML = '<b>' + esc(x.title) + '</b><ul>' + x.items.map(i => '<li>' + esc(i) + '</li>').join('') + '</ul>';
        } finally {
          Object.assign(cfg, old);
          b.disabled = false; b.textContent = 'Testar conexão';
        }
      }
    }, 'Testar conexão')
  ]));
  card.appendChild(el('div', { id: 'cfgTest', style: 'margin-top:14px' }));
  host.appendChild(card);

  host.appendChild(el('div', { class: 'card', style: 'margin-top:16px' }, [
    el('h2', {}, 'Contexto da Casa'),
    el('p', { style: 'font-size:13px;color:var(--tx-2);margin:7px 0 11px' },
      'Moeda, fuso, datas de ativação das comissões e limites da consulta.'),
    el('button', {
      class: 'btn', onclick: async (ev) => {
        const slot = ev.target.parentNode.querySelector('.ctxout');
        slot.innerHTML = '<span class="spin"></span>';
        try {
          const r = await apiGet('context');
          slot.innerHTML = '';
          slot.appendChild(el('pre', { class: 'code mono' }, JSON.stringify(r, null, 2)));
        } catch (e) {
          const x = explainError(e);
          slot.innerHTML = '<div class="errbox"><b>' + esc(x.title) + '</b></div>';
        }
      }
    }, 'Carregar /context'),
    el('div', { class: 'ctxout', style: 'margin-top:12px' })
  ]));
};

/* ============================================================ roteamento */
function render() {
  const host = $('#view');
  host.innerHTML = '';
  document.querySelectorAll('#side .nav').forEach(b =>
    b.classList.toggle('on', b.dataset.view === S.view));
  const fn = views[S.view] || views.caixa;
  const r = fn(host);
  if (r && typeof r.then === 'function') {
    S.busy = true;
    r.then(() => { S.lastAt = new Date(); }, () => {})
      .then(() => {
        S.busy = false;
        const lbl = $('#liveLbl');
        if (lbl) lbl.textContent = S.lastErr ? 'falhou às ' + clock(S.lastAt || new Date())
          : 'atualizado às ' + clock(S.lastAt);
        const dot = document.querySelector('.live .dot');
        if (dot) dot.className = 'dot' + (S.lastErr ? ' err' : (cfg.autoOn ? ' live' : ' off'));
      });
  }
}

function refresh() { render(); }

/* -------------------------------------------------------------- abertura */
function showApp() {
  $('#gate').classList.add('hid');
  $('#shell').classList.remove('hid');
  render();
  startAuto(refresh);
  apiGet('context').then(res => {
    const c = unwrap(res) || {};
    if (c.currency) CUR = c.currency;
    const b = $('#brandCtx');
    if (b) b.textContent = [c.currency, c.timezone || c.timeZone].filter(Boolean).join(' · ') || '—';
  }).catch(() => {});
}

function showGate(err) {
  $('#shell').classList.add('hid');
  $('#gate').classList.remove('hid');
  $('#gToken').value = cfg.token || '';
  $('#gBase').value = cfg.base || DEF_BASE;
  $('#gProxy').value = cfg.proxy || '';
  $('#gRemember').checked = !!cfg.remember;
  const box = $('#gateErr');
  if (err) {
    const x = explainError(err);
    box.classList.remove('hid');
    box.innerHTML = '<b>' + esc(x.title) + '</b><ul>' + x.items.map(i => '<li>' + esc(i) + '</li>').join('') + '</ul>';
  } else { box.classList.add('hid'); box.innerHTML = ''; }
}

function readGate() {
  cfg.token = $('#gToken').value.trim();
  cfg.base = $('#gBase').value.trim() || DEF_BASE;
  cfg.proxy = $('#gProxy').value.trim();
  cfg.remember = $('#gRemember').checked;
}

function wire() {
  $('#gEnter').addEventListener('click', () => {
    readGate();
    const aviso = tokenParecErrado(cfg.token);
    if (aviso) {
      showGate(new ApiError(aviso, 'http', 0, null));
      return;
    }
    saveCfg(); showApp();
  });

  $('#gToken').addEventListener('keydown', e => { if (e.key === 'Enter') $('#gEnter').click(); });

  $('#gTest').addEventListener('click', async (ev) => {
    readGate();
    const aviso = tokenParecErrado(cfg.token);
    if (aviso) { showGate(new ApiError(aviso, 'http', 0, null)); return; }
    const b = ev.target; b.disabled = true; b.textContent = 'testando…';
    try {
      const c = unwrap(await apiGet('context')) || {};
      $('#gateErr').classList.remove('hid');
      $('#gateErr').className = 'okbox';
      $('#gateErr').textContent = 'Conexão funcionando. Moeda ' + (c.currency || '?') +
        ', fuso ' + (c.timezone || c.timeZone || '?') + '. Pode entrar.';
    } catch (e) {
      $('#gateErr').className = 'errbox';
      showGate(e);
      $('#gateErr').className = 'errbox';
    } finally { b.disabled = false; b.textContent = 'Testar conexão'; }
  });

  document.querySelectorAll('#side .nav[data-view]').forEach(b => {
    b.addEventListener('click', () => { S.view = b.dataset.view; setGlobalErr(null); render(); });
  });

  $('#btnOut').addEventListener('click', () => {
    if (!confirm('Apagar o token salvo neste navegador e sair?')) return;
    cfg.token = ''; cfg.proxy = ''; wipeCfg();
    if (autoTimer) clearInterval(autoTimer);
    if (tickTimer) clearInterval(tickTimer);
    showGate(null);
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && cfg.autoOn && !S.busy) { nextAt = Date.now() + cfg.interval * 1000; refresh(); }
  });
}

loadCfg();
if (!cfg.proxy) cfg.proxy = DEF_PROXY;
wire();
/* Um token salvo que claramente nao e um token leva de volta ao portao com a
   explicacao, em vez de deixar a pagina repetindo 401 sem dizer o porque. */
const avisoSalvo = cfg.token ? tokenParecErrado(cfg.token) : null;
if (cfg.token && !avisoSalvo) showApp();
else showGate(avisoSalvo ? new ApiError(avisoSalvo, 'http', 0, null) : null);
