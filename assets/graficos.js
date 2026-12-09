/* ============================================================================
   01Bets BI — gráficos em SVG, sem biblioteca
   Paleta categórica validada para fundo escuro (banda de luminosidade, piso de
   croma, separação para daltonismo, piso de visão normal e contraste).
   Um eixo por gráfico. Séries sempre com rótulo direto, nunca só por cor.
   ========================================================================== */

const CORES = ['#86ad22', '#cf62a6', '#cf8a22', '#5a8ad6', '#2fa897'];
const CINZA = '#6b7076';
const cor = i => i < CORES.length ? CORES[i] : CINZA;

/* eixo de dinheiro: curto e com sinal preservado */
function eixoMoeda(v) {
  const neg = v < 0, a = Math.abs(v);
  const s = a >= 1000 ? (a / 1000).toFixed(a >= 10000 ? 0 : 1).replace('.', ',') + 'k'
                      : a.toFixed(0);
  return (neg ? '−' : '') + s;
}

const SVGNS = 'http://www.w3.org/2000/svg';
function sv(t, a) {
  const n = document.createElementNS(SVGNS, t);
  for (const k in a || {}) if (a[k] != null) n.setAttribute(k, a[k]);
  return n;
}

/* ------------------------------------------------------------------ linha */
/* series: [{nome, cor, pontos:[v...]}], rotulos: [texto...]  um só eixo Y    */
function linha(host, series, rotulos, opc) {
  opc = opc || {};
  host.innerHTML = '';
  const vis = series.filter(s => s.pontos.some(v => v != null));
  if (!vis.length || rotulos.length < 2) {
    host.appendChild(semDados(opc.vazio || 'filtros'));
    return;
  }
  const W = 680, H = 260, E = 46, D = 54, T = 16, B = 34;
  const todos = [].concat.apply([], vis.map(s => s.pontos)).filter(v => v != null);
  let min = Math.min.apply(null, todos), max = Math.max.apply(null, todos);
  if (opc.zero !== false) min = Math.min(0, min);
  if (max === min) { max = min + 1; }
  const folga = (max - min) * 0.08;
  max += folga; if (min < 0) min -= folga;
  const x = i => E + i * (W - E - D) / (rotulos.length - 1);
  const y = v => T + (max - v) * (H - T - B) / (max - min);

  const g = sv('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'gx', role: 'img' });
  g.appendChild(sv('title', {})).textContent = opc.titulo || 'Série temporal';

  /* grade e eixo: discretos */
  const passos = 4;
  for (let k = 0; k <= passos; k++) {
    const v = min + (max - min) * k / passos;
    const yy = y(v);
    g.appendChild(sv('line', { x1: E, x2: W - D, y1: yy, y2: yy, class: 'gx-grade' }));
    const t = sv('text', { x: E - 8, y: yy + 4, class: 'gx-eixo', 'text-anchor': 'end' });
    t.textContent = (opc.fmtY || (n => int(Math.round(n))))(v);
    g.appendChild(t);
  }
  if (min < 0) g.appendChild(sv('line', { x1: E, x2: W - D, y1: y(0), y2: y(0), class: 'gx-zero' }));

  rotulos.forEach((r, i) => {
    if (rotulos.length > 8 && i % 2) return;
    const t = sv('text', { x: x(i), y: H - 12, class: 'gx-eixo', 'text-anchor': 'middle' });
    t.textContent = r;
    g.appendChild(t);
  });

  vis.forEach((s, si) => {
    const c = s.cor || cor(si);
    let d = '', aberto = false;
    s.pontos.forEach((v, i) => {
      if (v == null) { aberto = false; return; }
      d += (aberto ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1) + ' ';
      aberto = true;
    });
    g.appendChild(sv('path', { d: d, fill: 'none', stroke: c, 'stroke-width': 2,
      'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    /* rótulo direto no fim da série: identidade sem depender da cor */
    let ult = -1;
    s.pontos.forEach((v, i) => { if (v != null) ult = i; });
    if (ult >= 0) {
      g.appendChild(sv('circle', { cx: x(ult), cy: y(s.pontos[ult]), r: 4, fill: c,
        stroke: 'var(--sf)', 'stroke-width': 2 }));
      const t = sv('text', { x: Math.min(W - 4, x(ult) + 8), y: y(s.pontos[ult]) + 4,
        class: 'gx-nome' });
      t.textContent = s.nome;
      g.appendChild(t);
    }
  });

  /* camada de leitura: toque ou passagem mostra todos os valores do ponto */
  const foco = sv('line', { x1: 0, x2: 0, y1: T, y2: H - B, class: 'gx-foco', opacity: 0 });
  g.appendChild(foco);
  const bolas = vis.map((s, si) => {
    const c = sv('circle', { r: 5, fill: s.cor || cor(si), stroke: 'var(--sf)',
      'stroke-width': 2, opacity: 0 });
    g.appendChild(c); return c;
  });
  const dica = el('div', { class: 'gx-dica' });
  const caixa = el('div', { class: 'gx-caixa' }, [g, dica]);
  host.appendChild(caixa);

  function mostra(ev) {
    const r = g.getBoundingClientRect();
    const px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
    const i = Math.max(0, Math.min(rotulos.length - 1,
      Math.round((px / r.width * W - E) / ((W - E - D) / (rotulos.length - 1)))));
    foco.setAttribute('x1', x(i)); foco.setAttribute('x2', x(i)); foco.setAttribute('opacity', 1);
    const l = [el('b', {}, rotulos[i])];
    vis.forEach((s, si) => {
      const v = s.pontos[i];
      bolas[si].setAttribute('opacity', v == null ? 0 : 1);
      if (v == null) return;
      bolas[si].setAttribute('cx', x(i)); bolas[si].setAttribute('cy', y(v));
      l.push(el('span', {}, [
        el('i', { style: 'background:' + (s.cor || cor(si)) }),
        document.createTextNode(s.nome + ' '),
        el('u', {}, (opc.fmt || (n => int(n)))(v))
      ]));
    });
    dica.innerHTML = ''; l.forEach(n => dica.appendChild(n));
    dica.style.left = Math.max(4, Math.min(r.width - 150, px - 75)) + 'px';
    dica.classList.add('on');
  }
  function some() { foco.setAttribute('opacity', 0); bolas.forEach(b => b.setAttribute('opacity', 0)); dica.classList.remove('on'); }
  caixa.addEventListener('mousemove', mostra);
  caixa.addEventListener('mouseleave', some);
  caixa.addEventListener('touchstart', mostra, { passive: true });
  caixa.addEventListener('touchmove', mostra, { passive: true });
  caixa.addEventListener('touchend', some);

  if (vis.length > 1) host.appendChild(legenda(vis.map((s, i) => ({ nome: s.nome, c: s.cor || cor(i) }))));
}

/* ------------------------------------------------------------------ rosca */
/* fatias: [{rotulo, valor}]  — composição de um todo                        */
function rosca(host, fatias, opc) {
  opc = opc || {};
  host.innerHTML = '';
  const uteis = fatias.filter(f => f.valor > 0);
  const total = uteis.reduce((t, f) => t + f.valor, 0);
  if (!total) { host.appendChild(semDados(opc.vazio || 'filtros')); return; }

  const W = 260, R = 108, r = 70, cx = 130, cy = 126;
  const g = sv('svg', { viewBox: '0 0 ' + W + ' 250', class: 'gx gx-rosca', role: 'img' });
  g.appendChild(sv('title', {})).textContent = opc.titulo || 'Composição';
  let ang = -Math.PI / 2;
  const vao = 0.018;                        /* 2px de folga entre fatias */
  uteis.forEach((f, i) => {
    const frac = f.valor / total;
    const a0 = ang + vao / 2, a1 = ang + frac * Math.PI * 2 - vao / 2;
    ang += frac * Math.PI * 2;
    if (a1 <= a0) return;
    const p = (ra, a) => [cx + ra * Math.cos(a), cy + ra * Math.sin(a)];
    const [x0, y0] = p(R, a0), [x1, y1] = p(R, a1), [x2, y2] = p(r, a1), [x3, y3] = p(r, a0);
    const gr = (a1 - a0) > Math.PI ? 1 : 0;
    const d = 'M' + x0 + ' ' + y0 + 'A' + R + ' ' + R + ' 0 ' + gr + ' 1 ' + x1 + ' ' + y1 +
              'L' + x2 + ' ' + y2 + 'A' + r + ' ' + r + ' 0 ' + gr + ' 0 ' + x3 + ' ' + y3 + 'Z';
    const path = sv('path', { d: d, fill: cor(i), class: 'gx-fatia' });
    path.appendChild(sv('title', {})).textContent =
      f.rotulo + ': ' + (opc.fmt || din)(f.valor) + ' (' + (frac * 100).toFixed(1).replace('.', ',') + '%)';
    g.appendChild(path);
  });
  const t1 = sv('text', { x: cx, y: cy - 2, class: 'gx-centro', 'text-anchor': 'middle' });
  t1.textContent = (opc.fmt || din)(total);
  g.appendChild(t1);
  const t2 = sv('text', { x: cx, y: cy + 20, class: 'gx-centro-s', 'text-anchor': 'middle' });
  t2.textContent = opc.centro || 'total';
  g.appendChild(t2);
  host.appendChild(g);
  host.appendChild(legenda(uteis.map((f, i) => ({
    nome: f.rotulo, c: cor(i),
    v: (opc.fmt || din)(f.valor) + ' · ' + (f.valor / total * 100).toFixed(0) + '%'
  }))));
}

function legenda(itens) {
  const l = el('div', { class: 'gx-leg' });
  itens.forEach(i => l.appendChild(el('span', {}, [
    el('i', { style: 'background:' + i.c }),
    document.createTextNode(i.nome),
    i.v ? el('u', {}, i.v) : null
  ].filter(Boolean))));
  return l;
}

/* ------------------------------------------------------------- medidor
   Arco semicircular com o número no centro: um indicador de destaque,
   não uma série. Usado para hold e margem, que são proporções de 0 a 1. */
function medidor(host, fatias, opc) {
  opc = opc || {};
  host.innerHTML = '';
  const uteis = fatias.filter(f => f.valor > 0);
  const total = uteis.reduce((t, f) => t + f.valor, 0);
  if (!total) { host.appendChild(semDados(opc.vazio || 'filtros')); return; }
  const W = 300, R = 128, r = 92, cx = 150, cy = 150;
  const g = sv('svg', { viewBox: '0 0 ' + W + ' 182', class: 'gx gx-med', role: 'img' });
  g.appendChild(sv('title', {})).textContent = opc.titulo || 'Composição';
  let ang = Math.PI;
  const vao = 0.02;
  uteis.forEach((f, i) => {
    const frac = f.valor / total;
    const a0 = ang + vao / 2, a1 = ang + frac * Math.PI - vao / 2;
    ang += frac * Math.PI;
    if (a1 <= a0) return;
    const p = (ra, a) => [cx + ra * Math.cos(a), cy + ra * Math.sin(a)];
    const [x0, y0] = p(R, a0), [x1, y1] = p(R, a1), [x2, y2] = p(r, a1), [x3, y3] = p(r, a0);
    const d = 'M' + x0 + ' ' + y0 + 'A' + R + ' ' + R + ' 0 0 1 ' + x1 + ' ' + y1 +
              'L' + x2 + ' ' + y2 + 'A' + r + ' ' + r + ' 0 0 0 ' + x3 + ' ' + y3 + 'Z';
    const path = sv('path', { d: d, fill: f.cor || cor(i), class: 'gx-fatia' });
    path.appendChild(sv('title', {})).textContent =
      f.rotulo + ': ' + (opc.fmt || din)(f.valor) + ' (' + (frac * 100).toFixed(1).replace('.', ',') + '%)';
    g.appendChild(path);
  });
  const t1 = sv('text', { x: cx, y: cy - 16, class: 'gx-med-v', 'text-anchor': 'middle' });
  t1.textContent = opc.centro != null ? opc.centro : (opc.fmt || din)(total);
  g.appendChild(t1);
  const t2 = sv('text', { x: cx, y: cy + 8, class: 'gx-centro-s', 'text-anchor': 'middle' });
  t2.textContent = opc.rotulo || '';
  g.appendChild(t2);
  host.appendChild(g);
  host.appendChild(legenda(uteis.map((f, i) => ({
    nome: f.rotulo, c: f.cor || cor(i),
    v: (opc.fmt || din)(f.valor) + ' · ' + (f.valor / total * 100).toFixed(0) + '%'
  }))));
}
