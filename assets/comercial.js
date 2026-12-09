/* ============================================================================
   01Bets BI — Fase 1: comercial e rentabilidade
   Série de seis semanas, variação, produtividade, concentração e as métricas
   de rede. A rentabilidade mora no painel Rentabilidade, que usa esta mesma série.

   Fonte: financial-summary (basis current_caixa), uma chamada por semana, e
   user-balances para os rankings. A API limita 31 dias por consulta, então a
   série de seis semanas é montada semana a semana e guardada em localStorage
   para não repetir a leitura a cada visita.
   Somente leitura. Nenhuma escrita na plataforma.
   ========================================================================== */

const SEMANAS = 6;
const CACHE_SEM = 'bi01.semanas.v1';

const C = { series: null, saldos: null, carregando: false, erro: null, aviso: '' };

/* -------------------------------------------------------------- semanas */
/* o início da semana é o que o Caixa da 01BETS declara em caixaWeekStartsOn
   (1 = segunda). Nada é suposto aqui. */
function inicioDaSemana(d) {
  const ini = (S.ctx && S.ctx.inicioSemana != null) ? S.ctx.inicioSemana : 1;
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() - ini + 7) % 7));
  return x;
}
function janelas(n) {
  const out = [];
  let ini = inicioDaSemana(new Date());
  for (let i = 0; i < n; i++) {
    const fim = new Date(ini); fim.setDate(fim.getDate() + 6);
    out.unshift({ de: iso(ini), ate: iso(fim), rotulo: brData(iso(ini)).slice(0, 5) });
    ini = new Date(ini); ini.setDate(ini.getDate() - 7);
  }
  return out;
}

/* ---------------------------------------------------------------- cache */
function leCache() {
  try { return JSON.parse(localStorage.getItem(CACHE_SEM) || '{}') || {}; }
  catch (e) { return {}; }
}
function gravaCache(c) {
  try { localStorage.setItem(CACHE_SEM, JSON.stringify(c)); } catch (e) {}
}

/* ------------------------------------------------------------ indicadores
   Nomes conforme o resumo do Caixa da própria API. Nada é inventado: quando
   um campo não vem, o indicador aparece como indisponível.                  */
/* a API declara missingCoverageIsZero: false — ausência não é zero. Por isso
   campo ausente vira null, e rubrica zerada é registrada para ser avisada. */
function medidaSemana(r) {
  const num = v => (v == null || v === '' || isNaN(Number(v))) ? null : Number(v);
  const n = v => { const x = num(v); return x == null ? 0 : x; };
  const RUBRICAS = [['cashierCommissions', 'cambista'], ['managerCommissions', 'gerente'],
                    ['areaManagerCommissions', 'gerente de área'],
                    ['cambistaProfitShares', 'participação do cambista']];
  const ausentes = [], zeradas = [];
  RUBRICAS.forEach(([c, rot]) => {
    const v = num(r[c]);
    if (v == null) ausentes.push(rot);
    else if (v === 0) zeradas.push(rot);
  });
  const volume = n(r.entries);
  const premios = n(r.grossPrizeOutflow);
  const com = RUBRICAS.reduce((t, [c]) => t + n(r[c]), 0);
  const bilhetes = n(r.ticketCount);
  const ggr = volume - premios;
  return {
    semCobertura: ausentes.concat(zeradas), rubricasAusentes: ausentes,
    volume: volume, premios: premios, comissoes: com, bilhetes: bilhetes,
    aberto: n(r.openEntries), ggr: ggr,
    liquido: r.net != null && r.net !== '' ? Number(r.net) : ggr - com,
    ticket: bilhetes > 0 ? volume / bilhetes : null,
    hold: volume > 0 ? ggr / volume : null,
    payout: volume > 0 ? premios / volume : null,
    absorcao: ggr > 0 ? com / ggr : null,
    equilibrio: volume > 0 ? com / volume : null
  };
}

async function carregarComercial(forcar) {
  if (C.carregando) return;
  C.carregando = true; C.erro = null;
  const js = janelas(SEMANAS);
  const cache = leCache();
  const hoje = iso(new Date());
  try {
    const série = [];
    for (let i = 0; i < js.length; i++) {
      const j = js[i];
      const ultima = j.ate >= hoje;            /* semana corrente muda: nunca fica em cache */
      const k = j.de + '_' + j.ate;
      if (!forcar && !ultima && cache[k]) { série.push(Object.assign({}, j, cache[k])); continue; }
      C.aviso = 'semana de ' + brData(j.de);
      pintaComercial();
      const r = linhas(await pedir('financial-summary',
        { basis: 'current_caixa', from: j.de, to: j.ate }))[0] || {};
      const m = medidaSemana(r);
      if (!ultima) { cache[k] = m; }
      série.push(Object.assign({}, j, m));
      await dorme(S.atraso || 250);
    }
    gravaCache(cache);
    C.series = série;

    /* rankings: últimas duas semanas completas */
    const compl = js.filter(j => j.ate < hoje);
    const b = compl[compl.length - 1], a = compl[compl.length - 2];
    if (a && b) {
      C.aviso = 'resultado por usuário';
      pintaComercial();
      const [la, lb] = [await saldos(a), await saldos(b)];
      C.saldos = { antes: la, agora: lb, rotA: a, rotB: b };
    } else C.saldos = null;
  } catch (e) {
    C.erro = e;
  } finally {
    C.carregando = false; C.aviso = '';
    pintaComercial();
  }
}
async function saldos(j) {
  const out = new Map();
  await percorre('user-balances', { from: j.de, to: j.ate, pageSize: PG }, lote =>
    lote.forEach(u => {
      const id = u.userId || u.id;
      if (!id) return;
      const n = v => (v == null || v === '' || isNaN(Number(v))) ? 0 : Number(v);
      out.set(id, {
        id: id, nome: u.name || u.userName || u.username || nomeDe('user', id),
        volume: n(u.entries != null ? u.entries : u.stake),
        bilhetes: n(u.ticketCount),
        liquido: n(u.net != null ? u.net : u.result)
      });
    }));
  return out;
}

/* ------------------------------------------------------------- desenhos */
function pct(v, casas) {
  if (v == null || isNaN(v)) return '—';
  return (v * 100).toFixed(casas == null ? 1 : casas).replace('.', ',') + '%';
}
function variacao(atual, anterior) {
  if (anterior == null || anterior === 0) return null;
  return (atual - anterior) / Math.abs(anterior);
}
function cartaoNum(rot, val, sub, cls) {
  return el('div', { class: 'd' }, [
    el('div', { class: 'r' }, rot),
    el('div', { class: 'v ' + (cls || '') }, val),
    sub ? el('div', { class: 's' }, sub) : null
  ].filter(Boolean));
}

function pintaComercial() {
  const host = $('#comercialCorpo');
  if (!host) return;
  host.innerHTML = '';
  host.appendChild(cabecalhoPainel('comercial'));
  if (S.ctx) host.appendChild(el('p', { class: 'base-decl', style: 'margin:-6px 0 12px' },
    'Semana do Caixa começando em ' +
    ['domingo','segunda','terça','quarta','quinta','sexta','sábado'][S.ctx.inicioSemana || 1] +
    ', conforme a própria API declara. Fuso da operação: ' + (S.ctx.fuso || 'não informado') + '.'));

  if (!C.series && !C.erro) {
    host.appendChild(el('div', { class: 'card' }, [
      el('div', { class: 'pergunta' }, 'Comercial e rentabilidade'),
      el('p', { class: 'base' },
        'Série das últimas ' + SEMANAS + ' semanas, lida no resumo do Caixa da API, ' +
        'uma semana por vez. As semanas fechadas ficam guardadas neste aparelho; ' +
        'a semana corrente é relida sempre.'),
      C.carregando
        ? el('div', { class: 'blt-carregando' }, 'lendo ' + (C.aviso || 'a API') + '…')
        : el('button', { class: 'btn pri', onclick: () => carregarComercial(false) },
            'Montar a série de ' + SEMANAS + ' semanas')
    ]));
    return;
  }
  if (C.erro && !C.series) {
    host.appendChild(el('div', { class: 'card' }, [
      el('div', { class: 'pergunta' }, 'Não deu para montar a série'),
      el('p', { class: 'base' }, explica(C.erro)),
      el('button', { class: 'btn', onclick: () => carregarComercial(true) }, 'Tentar de novo')
    ]));
    return;
  }

  const s = C.series, u = s[s.length - 1], p = s[s.length - 2];

  /* ---------------------------------------------- COM-01, COM-02, COM-14 */
  const vv = variacao(u.volume, p ? p.volume : null);
  const topo = el('div', { class: 'dest' }, [
    cartaoNum('Volume da semana', din(u.volume),
      vv == null ? 'sem semana anterior' : pct(vv) + ' ante a semana anterior', sinalCls(vv)),
    cartaoNum('Bilhetes', int(u.bilhetes),
      p ? din(u.ticket) + ' de ticket médio' : null),
    cartaoNum('Resultado após comissões', din(u.liquido), 'margem ' +
      (u.volume > 0 ? pct(u.liquido / u.volume) : '—'), sinalCls(u.liquido)),
    cartaoNum('Em aberto', din(u.aberto), 'ainda não liquidado')
  ]);
  host.appendChild(topo);

  const serieCard = (titulo, base, campo, fmt, sinal) => {
    const c = el('div', { class: 'card' });
    c.appendChild(el('div', { class: 'pergunta' }, titulo));
    c.appendChild(el('p', { class: 'base' }, base));
    const g = el('div', { class: 'barras' });
    barras(g, s.map(x => ({
      chave: x.de, rotulo: 'semana de ' + x.rotulo,
      v: x[campo], texto: fmt(x[campo]),
      sub: campo === 'volume' ? int(x.bilhetes) + ' bilhetes · ticket ' + din(x.ticket) : null
    })), { sinal: !!sinal });
    c.appendChild(g);
    return c;
  };

  const cv = el('div', { class: 'card' });
  cv.appendChild(el('div', { class: 'pergunta' },
    rot('COM-01', 'Como o volume evoluiu nas seis semanas?')));
  const hv = el('div', {});
  cv.appendChild(hv);
  linha(hv, [{ nome: 'Volume', pontos: s.map(x => x.volume) }], s.map(x => x.rotulo),
    { fmt: din, fmtY: eixoMoeda, titulo: 'Volume por semana' });
  cv.appendChild(el('p', { class: 'base-decl' },
    'Semanas de segunda a domingo. A última pode estar em andamento.'));
  host.appendChild(cv);

  host.appendChild(serieCard('Como o volume apostado evoluiu nas últimas seis semanas?',
    'Entradas registradas no Caixa por semana, de segunda a domingo. A barra mostra o ' +
    'volume; abaixo, a quantidade de bilhetes e o ticket médio (volume ÷ bilhetes).',
    'volume', din));

  host.appendChild(serieCard('O resultado após comissões segurou cada semana?',
    'Resultado líquido do Caixa: GGR menos as comissões de cambista, gerente, gerente de ' +
    'área e participações. Barras à esquerda do eixo são semanas negativas.',
    'liquido', din, true));

  /* ------------------------------------------------ COM-14 decomposição */
  if (p) {
    const dQ = (u.bilhetes - p.bilhetes) * (p.ticket || 0);
    const dT = u.bilhetes * ((u.ticket || 0) - (p.ticket || 0));
    const c = el('div', { class: 'card' });
    c.appendChild(el('div', { class: 'pergunta' }, 'A variação de volume veio de mais bilhetes ou de bilhete maior?'));
    c.appendChild(el('p', { class: 'base' },
      'Decomposição exata: ΔV = (Q₁−Q₀)×T₀ + Q₁×(T₁−T₀), com Q = bilhetes e T = ticket médio. ' +
      'É aritmética, não causa.'));
    const g = el('div', { class: 'barras' });
    barras(g, [
      { chave: 'q', rotulo: 'Efeito quantidade', v: dQ, texto: din(dQ),
        sub: int(p.bilhetes) + ' → ' + int(u.bilhetes) + ' bilhetes' },
      { chave: 't', rotulo: 'Efeito ticket médio', v: dT, texto: din(dT),
        sub: din(p.ticket) + ' → ' + din(u.ticket) },
      { chave: 'v', rotulo: 'Variação total', v: u.volume - p.volume, texto: din(u.volume - p.volume),
        sub: din(p.volume) + ' → ' + din(u.volume) }
    ], { sinal: true });
    c.appendChild(g);
    host.appendChild(c);
  }

  /* ----------------------------------------- COM-04/05, COM-08, REN-07 */
  if (C.saldos) host.appendChild(blocoRanking());
  else host.appendChild(el('div', { class: 'card' }, [
    el('div', { class: 'pergunta' }, 'Quem puxou o volume para cima e para baixo?'),
    el('p', { class: 'base' },
      'Precisa de duas semanas completas no período lido para comparar. ' +
      'A comparação usa o resultado por usuário da API.')
  ]));

  host.appendChild(el('div', { class: 'card' }, [
    el('p', { class: 'base' },
      'Custos operacionais, ajuda de custo, internet fixa, metas e participação societária não ' +
      'existem na API: vêm da planilha. Enquanto ela não for importada, o resultado desta tela ' +
      'é o resultado após as comissões registradas, não o lucro real.'),
    el('button', { class: 'btn', onclick: () => carregarComercial(true) }, 'Reler todas as semanas')
  ]));
}

function blocoRanking() {
  const { antes, agora, rotA, rotB } = C.saldos;
  const chaves = new Set([].concat(Array.from(antes.keys()), Array.from(agora.keys())));
  const linhasR = [];
  chaves.forEach(id => {
    const a = antes.get(id), b = agora.get(id);
    const va = a ? a.volume : 0, vb = b ? b.volume : 0;
    if (va === 0 && vb === 0) return;
    linhasR.push({
      id: id, nome: (b && b.nome) || (a && a.nome) || id,
      antes: va, agora: vb, dif: vb - va, var: variacao(vb, va),
      bilhetes: b ? b.bilhetes : 0, liquido: b ? b.liquido : 0
    });
  });
  const total = linhasR.reduce((t, x) => t + x.agora, 0);
  linhasR.sort((x, y) => y.dif - x.dif);

  const c = el('div', { class: 'card' });
  c.appendChild(el('div', { class: 'pergunta' }, 'Quem puxou o volume para cima e para baixo?'));
  c.appendChild(el('p', { class: 'base' },
    'Diferença de volume entre a semana de ' + brData(rotB.de) + ' e a de ' + brData(rotA.de) +
    ', em reais. O percentual vem ao lado da base anterior, para não dar peso a variação grande ' +
    'sobre base pequena.'));
  const g = el('div', { class: 'barras' });
  const topo = linhasR.slice(0, 5).concat(linhasR.slice(-5).filter(x => x.dif < 0));
  const vistos = new Set();
  barras(g, topo.filter(x => !vistos.has(x.id) && vistos.add(x.id)).map(x => ({
    chave: x.id, rotulo: x.nome, v: x.dif, texto: din(x.dif),
    sub: din(x.antes) + ' → ' + din(x.agora) + (x.var == null ? '' : ' · ' + pct(x.var, 0))
  })), { sinal: true });
  c.appendChild(g);

  /* COM-08 concentração */
  const ord = linhasR.slice().sort((a, b) => b.agora - a.agora);
  const top5 = ord.slice(0, 5).reduce((t, x) => t + x.agora, 0);
  const hhi = total > 0 ? ord.reduce((t, x) => t + Math.pow(x.agora / total, 2), 0) : null;
  c.appendChild(el('p', { class: 'base', style: 'margin-top:14px' },
    total > 0
      ? 'Os 5 maiores respondem por ' + pct(top5 / total, 0) + ' do volume da semana, entre ' +
        ord.filter(x => x.agora > 0).length + ' operadores com emissão. HHI de ' +
        (hhi * 10000).toFixed(0) + ' pontos.'
      : 'A semana não registra volume por usuário.'));
  return c;
}
