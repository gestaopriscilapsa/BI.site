/* ============================================================================
   01Bets BI — painéis na divisão da seção 5 da base de conhecimento
   Executiva · Comercial e rede · Rentabilidade · Esportivo e produtos · Operação

   Cada número aponta para um verbete do dicionário (assets/dicionario.js), que
   carrega a fórmula, a fonte e a base. Onde a Fase 0 mostrou que a API não
   sustenta o indicador, o painel diz isso em vez de estimar.
   ========================================================================== */

const RES = { porPeriodo: new Map(), carregando: false };

async function resumoPeriodo() {
  const k = S.de + '_' + S.ate;
  if (RES.porPeriodo.has(k)) return RES.porPeriodo.get(k);
  if (RES.carregando) return null;
  RES.carregando = true;
  try {
    const r = linhas(await pedir('financial-summary',
      { basis: 'current_caixa', from: S.de, to: S.ate }))[0] || {};
    const m = medidaSemana(r);
    RES.porPeriodo.set(k, m);
    return m;
  } catch (e) { return null; }
  finally { RES.carregando = false; }
}

/* cartão de destaque no formato da referência: ícone, rótulo, número grande
   e uma régua de cor que diz o sinal sem depender só do texto */
function cartaoCor(id, icone, tom, valor, sub) {
  return el('div', { class: 'dc ' + tom }, [
    el('div', { class: 'ic' }, icone),
    el('div', { class: 'r' }, rot(id)),
    el('div', { class: 'v' }, valor),
    sub ? el('div', { class: 's' }, sub) : null,
    el('div', { class: 'barra' })
  ].filter(Boolean));
}
function cartao(id, valor, sub, cls) {
  return el('div', { class: 'd' }, [
    el('div', { class: 'r' }, rot(id)),
    el('div', { class: 'v ' + (cls || '') }, valor),
    sub ? el('div', { class: 's' }, sub) : null
  ].filter(Boolean));
}
function pcg(v, casas) {
  if (v == null || isNaN(v)) return 'N/A';
  return (v * 100).toFixed(casas == null ? 1 : casas).replace('.', ',') + '%';
}
function declara(texto) { return el('p', { class: 'base-decl' }, texto); }
function cartaoCard(titulo, id) {
  const c = el('div', { class: 'card' });
  c.appendChild(el('div', { class: 'pergunta' }, id ? rot(id, titulo) : titulo));
  return c;
}

/* ===================================================== 1. VISÃO EXECUTIVA */
function pintaExecutiva() {
  const host = $('#telaExecutiva');
  host.innerHTML = '';
  host.appendChild(cabecalhoPainel('executiva'));
  const F = S.fatos;
  if (!F) { host.appendChild(carregandoComForma()); return; }

  const R = recorte();
  const todos = R.simples.concat(R.multiplos);
  const m = medir(todos);
  const abertos = todos.filter(r => !r.liquidado);
  const apostadoAberto = abertos.reduce((t, r) => t + r.stake, 0);
  const potencial = abertos.reduce((t, r) => t + (r.odd != null ? r.stake * r.odd : r.stake), 0);
  const emitidos = todos.length + (F.cancelados || []).length;
  const volume = todos.reduce((t, r) => t + r.stake, 0);

  /* período sem movimento não é falha: é um dia que ainda não começou a girar */
  if (!todos.length) {
    const v = el('div', { class: 'card' });
    v.appendChild(el('div', { class: 'pergunta' }, 'Este período ainda não tem movimento'));
    v.appendChild(el('p', { class: 'base' },
      'A leitura foi feita e a API respondeu: ' + S.rotPeriodo + ' não registra bilhete válido ' +
      'até agora. A operação fecha o dia pelo fuso ' + ((S.ctx && S.ctx.fuso) || 'da plataforma') +
      ', onde agora são ' +
      (S.ctx && S.ctx.fuso
        ? new Date().toLocaleTimeString('pt-BR', { timeZone: S.ctx.fuso, hour: '2-digit', minute: '2-digit' })
        : new Date().toLocaleTimeString('pt-BR')) + '.'));
    const bs = el('div', { style: 'display:flex;gap:9px;flex-wrap:wrap' });
    PERIODOS().filter(p => ['Ontem', 'Semana atual', 'Últimas 6 semanas'].indexOf(p.rotulo) >= 0)
      .forEach(p => {
        const b = el('button', { class: 'btn' }, 'Ver ' + p.rotulo.toLowerCase());
        b.addEventListener('click', () => {
          S.de = p.de; S.ate = p.ate; S.rotPeriodo = p.rotulo; carregar();
        });
        bs.appendChild(b);
      });
    v.appendChild(bs);
    host.appendChild(v);
  }

  const g = el('div', { class: 'dest-cor' });
  g.appendChild(cartaoCor('volume', '◎', 'lima', din(volume),
    int(todos.length) + ' bilhetes válidos · ticket ' +
    (todos.length ? din(volume / todos.length) : 'N/A')));
  g.appendChild(cartaoCor('apostadoFinalizado', '▣', 'neutro', din(m.stake),
    int(m.n) + ' bilhetes liquidados'));
  g.appendChild(cartaoCor('ggr', '◭', m.casa >= 0 ? 'lima' : 'rubro', din(m.casa),
    'hold ' + pcg(m.stake > 0 ? m.casa / m.stake : null) + ' · prêmios ' + din(m.pago)));
  g.appendChild(cartaoCor('aberto', '◷', 'ambar', din(apostadoAberto),
    int(abertos.length) + ' bilhetes · obrigação até ' + din(potencial)));
  host.appendChild(g);

  /* comissões e resultado vêm do Caixa, não dos bilhetes */
  const cr = cartaoCard('Resultado após as comissões registradas', 'resultado');
  const alvo = el('div', { class: 'dest' });
  cr.appendChild(alvo);
  cr.appendChild(declara('O Caixa é a fonte das comissões; os bilhetes são a fonte do GGR. ' +
    'São bases distintas por construção: o Caixa fecha pela política CAIXA_USERS_OPEN_INCLUSIVE, ' +
    'isto é, pelo caixa aberto de cada operador, enquanto os bilhetes são contados pela data de ' +
    'emissão. Em períodos curtos os dois números divergem legitimamente; em semanas fechadas ' +
    'eles convergem. Não some um com o outro.'));
  host.appendChild(cr);
  resumoPeriodo().then(res => {
    alvo.innerHTML = '';
    if (!res) { alvo.appendChild(el('p', { class: 'base' }, 'Resumo do Caixa indisponível agora.')); return; }
    alvo.appendChild(cartao('comissoes', din(res.comissoes),
      'cambista, gerente, gerente de área e participações'));
    if (S.ctx && S.ctx.faltaNaoEhZero && res.semCobertura && res.semCobertura.length) {
      cr.appendChild(el('div', { class: 'semfonte' }, [
        el('b', {}, 'Rubrica sem valor'),
        document.createTextNode('A API avisa que ausência de cobertura não é zero. ' +
          'Vieram zeradas: ' + res.semCobertura.join(', ') + '. Pode ser ausência de registro ' +
          'no período, não necessariamente comissão igual a zero.')
      ]));
    }
    alvo.appendChild(cartao('resultado', din(res.liquido),
      'margem ' + pcg(res.volume > 0 ? res.liquido / res.volume : null), sinalCls(res.liquido)));
  });

  /* obrigações em aberto: o que dá para dizer sem modelo de risco */
  const ex = cartaoCard('Qual a obrigação máxima ainda em aberto?', 'exposicao');
  ex.appendChild(el('p', { class: 'base' },
    'Soma de valor apostado × cotação total dos bilhetes ainda não liquidados.'));
  const ge = el('div', { class: 'dest' });
  ge.appendChild(cartao('exposicao', din(potencial), int(abertos.length) + ' bilhetes'));
  ge.appendChild(cartao('aberto', din(apostadoAberto), 'já recebido desses bilhetes'));
  ex.appendChild(ge);
  ex.appendChild(declara('Essa soma é o cenário em que todos se confirmassem ao mesmo tempo. ' +
    'Não é perda esperada, e a API não oferece probabilidade para calcular uma.'));
  host.appendChild(ex);

  /* qualidade e composição da base lida */
  const q = cartaoCard('Sobre o que estes números falam');
  q.appendChild(el('div', { class: 'ren-g' }, [
    el('div', {}, [el('i', {}, 'Período'), el('u', {}, S.rotPeriodo)]),
    el('div', {}, [el('i', {}, 'Fuso da operação'),
      el('u', {}, (S.ctx && S.ctx.fuso) || 'não informado')]),
    el('div', {}, [el('i', {}, 'Extraído em'), el('u', {},
      S.ctx && S.ctx.extraidoEm ? new Date(S.ctx.extraidoEm).toLocaleString('pt-BR') : '—')]),
    el('div', {}, [el('i', {}, 'Bilhetes emitidos'), el('u', {}, int(emitidos))]),
    el('div', {}, [el('i', {}, 'Anulados e cancelados'), el('u', {}, int((F.cancelados || []).length))]),
    el('div', {}, [el('i', {}, 'Seleções lidas'), el('u', {}, int(F.selecoes))]),
    el('div', {}, [el('i', {}, 'De uma seleção'), el('u', {},
      pcg(todos.length ? R.simples.length / todos.length : null, 0))]),
    el('div', {}, [el('i', {}, 'Base de data'), el('u', {}, 'emissão do bilhete')]),
    el('div', {}, [el('i', {}, 'Leitura'), el('u', {}, 'páginas ao vivo')])
  ]));
  q.appendChild(declara('Anulados e cancelados ficam fora de todos os totais financeiros. ' +
    'Bilhete e seleção são grãos separados: o valor de uma múltipla não é repetido por partida.'));
  host.appendChild(q);

  /* como os liquidados terminaram: ganho, perdido e encerrado antes */
  const porSt = st => todos.filter(r => r.liquidado && r.st === st);
  const gan = porSt('WON'), per = porSt('LOST'), enc = porSt('CASHED_OUT');
  const soma = (l, c) => l.reduce((t, r) => t + r[c], 0);
  const des = cartaoCard('Como os bilhetes liquidados terminaram?', 'apostadoFinalizado');
  des.appendChild(el('p', { class: 'base' },
    'Os três desfechos somam o apostado finalizado. Anulados e cancelados não entram.'));
  const gd = el('div', { class: 'ren' });
  [['Ganhos', 'ganhos', gan, 'g'], ['Perdidos', 'perdidos', per, 'p'],
   ['Encerrados antes', 'encerrados', enc, 'a']].forEach(([rotulo, verb, lista, cl]) => {
    const ap = soma(lista, 'stake'), pg = soma(lista, 'pago');
    const bl = el('div', { class: 'ren-s' });
    bl.appendChild(el('div', { class: 'ren-c' }, [
      el('b', {}, rot(verb, rotulo)),
      el('span', { class: sinalCls(ap - pg) }, din(ap - pg))
    ]));
    const gg = el('div', { class: 'ren-g' });
    const cel = (r, v, c2) => gg.appendChild(el('div', {}, [el('i', {}, r), el('u', { class: c2 || '' }, v)]));
    cel('Bilhetes', int(lista.length));
    cel('Participação', pcg(m.n ? lista.length / m.n : null, 0));
    cel('Apostado', din(ap));
    cel('Pago', din(pg));
    cel('Resultado casa', din(ap - pg), sinalCls(ap - pg));
    cel('Hold', pcg(ap > 0 ? (ap - pg) / ap : null));
    bl.appendChild(gg);
    gd.appendChild(bl);
  });
  des.appendChild(gd);
  const hd = el('div', {});
  des.appendChild(hd);
  rosca(hd, [
    { rotulo: 'Ganhos', valor: soma(gan, 'stake') },
    { rotulo: 'Perdidos', valor: soma(per, 'stake') },
    { rotulo: 'Encerrados antes', valor: soma(enc, 'stake') }
  ], { centro: 'apostado finalizado' });
  des.appendChild(declara('Fonte: bilhetes do período, pelas situações WON, LOST e ' +
    'CASHED_OUT da API. “Resultado casa” é o apostado menos o que foi pago — ' +
    'nos ganhos ele é naturalmente negativo.'));
  host.appendChild(des);

  /* composição do apostado: para onde o dinheiro do período foi */
  const comp = cartaoCard('Como o apostado do período se divide?');
  comp.appendChild(el('p', { class: 'base' },
    'Prêmios apurados e GGR saem dos bilhetes liquidados; o volume em aberto ainda não ' +
    'tem desfecho e fica fora do resultado.'));
  const hr = el('div', {});
  comp.appendChild(hr);
  medidor(hr, [
    { rotulo: 'Prêmios apurados', valor: m.pago, cor: CORES[2] },
    { rotulo: 'GGR', valor: Math.max(0, m.casa), cor: '#86ad22' },
    { rotulo: 'Em aberto', valor: apostadoAberto, cor: CORES[3] }
  ], { centro: din(volume), rotulo: 'apostado no período' });
  if (m.casa < 0) comp.appendChild(declara('O GGR do período é negativo (' + din(m.casa) +
    '), então não ocupa fatia: os prêmios superaram o apostado liquidado.'));
  host.appendChild(comp);

  /* série diária: volume e resultado, em gráficos separados porque as escalas diferem */
  const dias = Array.from(new Set(todos.map(r => r.dia))).sort();
  if (dias.length > 1) {
    const porDia = new Map(dias.map(d => [d, []]));
    todos.forEach(r => porDia.get(r.dia).push(r));
    const vol = dias.map(d => porDia.get(d).reduce((t, r) => t + r.stake, 0));
    const ggr = dias.map(d => medir(porDia.get(d)).casa);

    const c1 = cartaoCard('Como o volume se distribuiu no período?', 'volume');
    const h1 = el('div', {});
    c1.appendChild(h1);
    linha(h1, [{ nome: 'Volume apostado', pontos: vol }],
      dias.map(d => brData(d).slice(0, 5)),
      { fmt: din, fmtY: eixoMoeda, titulo: 'Volume por dia' });
    c1.appendChild(declara('Pela data de emissão do bilhete.'));
    host.appendChild(c1);

    const c2 = cartaoCard('E o GGR, dia a dia?', 'ggr');
    const h2 = el('div', {});
    c2.appendChild(h2);
    linha(h2, [{ nome: 'GGR', pontos: ggr }], dias.map(d => brData(d).slice(0, 5)),
      { fmt: din, fmtY: eixoMoeda, titulo: 'GGR por dia' });
    c2.appendChild(declara('Pela data de emissão, só dos bilhetes já liquidados. ' +
      'Volume e GGR estão em gráficos separados porque têm escalas diferentes.'));
    host.appendChild(c2);
  }

  host.appendChild(avisoSemFonte('custos'));
  host.appendChild(avisoSemFonte('risco'));
}

/* carregamento com forma e progresso: a leitura de um dia inteiro leva
   minutos, e tela preta não informa nada */
function carregandoComForma() {
  const n = el('div');
  const esq = el('div', { class: 'esq' });
  for (let i = 0; i < 4; i++) esq.appendChild(el('div', { class: 'esq-c' }));
  n.appendChild(esq);
  const p = el('div', { class: 'prog' });
  p.appendChild(el('b', {}, 'Lendo a operação na API'));
  p.appendChild(el('p', {},
    'Primeiro os bilhetes, depois as seleções de cada um. Um dia movimentado tem ' +
    'dezenas de milhares de seleções, e a API entrega mil por vez — por isso demora. ' +
    'Pode deixar aberto: a tela se preenche sozinha quando terminar.'));
  const tr = el('div', { class: 'tr' });
  const barra = el('i', { style: 'width:6%' });
  tr.appendChild(barra);
  p.appendChild(tr);
  const nota = el('div', { class: 'n' }, $('#rotEstado') ? $('#rotEstado').textContent : 'iniciando');
  p.appendChild(nota);
  /* acompanha o mesmo texto de estado que o cabeçalho já mostra */
  const t = setInterval(() => {
    if (!document.body.contains(nota)) { clearInterval(t); return; }
    const txt = $('#rotEstado') ? $('#rotEstado').textContent : '';
    nota.textContent = txt;
    const m = /([\d.]+)/.exec(txt);
    if (m) {
      const v = Number(m[1].replace(/\./g, ''));
      if (!isNaN(v)) barra.style.width = Math.min(96, 6 + Math.log10(Math.max(1, v)) * 20) + '%';
    }
  }, 600);
  n.appendChild(p);
  return n;
}

/* ====================================================== 3. RENTABILIDADE */
function pintaRentabilidade() {
  const host = $('#telaRentabilidade');
  host.innerHTML = '';
  host.appendChild(cabecalhoPainel('rentabilidade'));
  if (!C.series) {
    host.appendChild(el('div', { class: 'card' }, [
      el('div', { class: 'pergunta' }, 'Rentabilidade por semana'),
      el('p', { class: 'base' },
        'Usa a mesma série semanal do painel Comercial. Monte a série ali e esta tela se preenche.'),
      C.carregando
        ? el('div', { class: 'blt-carregando' }, 'lendo ' + (C.aviso || 'a API') + '…')
        : el('button', { class: 'btn pri', onclick: () => carregarComercial(false) },
            'Montar a série de 6 semanas')
    ]));
    return;
  }
  const s = C.series, hoje = iso(new Date());
  const compl = s.filter(x => x.ate < hoje);
  const u = s[s.length - 1], p = s[s.length - 2];

  const topo = el('div', { class: 'dest' });
  topo.appendChild(cartao('hold', pcg(u.hold), 'semana de ' + u.rotulo));
  topo.appendChild(cartao('payout', pcg(u.payout), 'semana de ' + u.rotulo));
  topo.appendChild(cartao('REN-01', u.absorcao == null ? 'base não aplicável' : pcg(u.absorcao, 0),
    'comissões ÷ GGR'));
  topo.appendChild(cartao('REN-03',
    (u.hold != null && u.equilibrio != null) ? pcg(u.hold - u.equilibrio) : 'N/A',
    'folga sobre o equilíbrio', sinalCls(u.hold - u.equilibrio)));
  host.appendChild(topo);

  /* série por semana */
  const c = cartaoCard('Como cada semana se comportou?', 'REN-02');
  c.appendChild(el('p', { class: 'base' },
    'Absorção só é calculada com GGR positivo. Denominador zero retorna N/A, nunca zero.'));
  const grade = el('div', { class: 'ren' });
  s.forEach(x => {
    const desvio = (x.hold != null && x.equilibrio != null) ? x.hold - x.equilibrio : null;
    const bl = el('div', { class: 'ren-s' });
    bl.appendChild(el('div', { class: 'ren-c' }, [
      el('b', {}, 'semana de ' + x.rotulo + (x.ate >= hoje ? ' · em andamento' : '')),
      el('span', { class: sinalCls(x.liquido) }, din(x.liquido))
    ]));
    const gg = el('div', { class: 'ren-g' });
    const cel = (r, v, cl) => gg.appendChild(el('div', {}, [el('i', {}, r), el('u', { class: cl || '' }, v)]));
    cel('Hold bruto', pcg(x.hold));
    cel('Payout', pcg(x.payout));
    cel('Absorção', x.absorcao == null ? 'N/A' : pcg(x.absorcao, 0));
    cel('Equilíbrio', pcg(x.equilibrio));
    cel('Desvio', desvio == null ? 'N/A' : pcg(desvio), sinalCls(desvio));
    cel('Margem', pcg(x.volume > 0 ? x.liquido / x.volume : null), sinalCls(x.liquido));
    bl.appendChild(gg);
    grade.appendChild(bl);
  });
  c.appendChild(grade);
  c.appendChild(botaoCsv('rentabilidade-semanal',
    ['Semana', 'Volume', 'Premios', 'Comissoes', 'Resultado', 'Hold', 'Payout', 'Absorcao', 'Equilibrio'],
    () => s.map(x => [x.de, x.volume, x.premios, x.comissoes, x.liquido,
      x.hold == null ? '' : x.hold, x.payout == null ? '' : x.payout,
      x.absorcao == null ? '' : x.absorcao, x.equilibrio == null ? '' : x.equilibrio])));
  c.appendChild(declara('Semanas em andamento não são comparáveis às fechadas: ' +
    'estão marcadas e ficam fora da contagem abaixo.'));
  host.appendChild(c);

  /* três percentuais na mesma unidade: um eixo só */
  const cl = cartaoCard('Hold, payout e equilíbrio ao longo das semanas', 'REN-03');
  const hl = el('div', {});
  cl.appendChild(hl);
  linha(hl, [
    { nome: 'Hold', pontos: s.map(x => x.hold == null ? null : x.hold * 100) },
    { nome: 'Equilíbrio', pontos: s.map(x => x.equilibrio == null ? null : x.equilibrio * 100) },
    { nome: 'Payout', pontos: s.map(x => x.payout == null ? null : x.payout * 100) }
  ], s.map(x => x.rotulo), {
    fmt: v => v.toFixed(1).replace('.', ',') + '%',
    fmtY: v => v.toFixed(0) + '%', titulo: 'Hold, equilíbrio e payout por semana'
  });
  cl.appendChild(declara('Os três são percentuais do apostado finalizado, por isso ' +
    'dividem o mesmo eixo. Hold acima do equilíbrio significa comissões cobertas.'));
  host.appendChild(cl);

  /* REN-05 */
  const neg = compl.filter(x => x.liquido < 0).length;
  const f = cartaoCard('Com que frequência a semana fecha negativa?', 'REN-05');
  f.appendChild(el('div', { class: 'dest' }, [
    cartao('REN-05', compl.length ? pcg(neg / compl.length, 0) : 'N/A',
      neg + ' de ' + compl.length + ' semanas completas'),
    cartao('REN-10', pcg(compl.length ? compl.reduce((t, x) => t + x.premios, 0) /
      Math.max(1, compl.reduce((t, x) => t + x.volume, 0)) : null), 'payout acumulado')
  ]));
  host.appendChild(f);

  /* REN-12 */
  if (p) {
    const b = cartaoCard('O que explica a diferença entre as duas últimas semanas?', 'REN-12');
    const g = el('div', { class: 'barras' });
    barras(g, [
      { chave: 'v', rotulo: 'Volume', v: u.volume - p.volume, texto: din(u.volume - p.volume) },
      { chave: 'p', rotulo: 'Prêmios', v: -(u.premios - p.premios), texto: din(-(u.premios - p.premios)) },
      { chave: 'c', rotulo: 'Comissões', v: -(u.comissoes - p.comissoes), texto: din(-(u.comissoes - p.comissoes)) },
      { chave: 'r', rotulo: 'Resultado', v: u.liquido - p.liquido, texto: din(u.liquido - p.liquido) }
    ], { sinal: true });
    b.appendChild(g);
    b.appendChild(declara('Decomposição aritmética. Não afirma causa.'));
    host.appendChild(b);
  }

  host.appendChild(avisoSemFonte('custos'));
}

/* ================================================ 4. ESPORTIVO E PRODUTOS */
function faixaOdd(o) {
  if (o == null || isNaN(o)) return 'sem cotação';
  if (o < 1.5) return 'até 1,50';
  if (o < 2) return '1,50 a 2,00';
  if (o < 3) return '2,00 a 3,00';
  if (o < 5) return '3,00 a 5,00';
  if (o < 10) return '5,00 a 10,00';
  return '10,00 ou mais';
}
function faixaPernas(q) {
  if (q <= 1) return '1 seleção';
  if (q >= 5) return '5 ou mais';
  return q + ' seleções';
}
function blocoDimensao(titulo, id, rows, chave, ordem) {
  const g = new Map();
  rows.forEach(r => {
    const k = chave(r);
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(r);
  });
  let itens = Array.from(g.entries()).map(([k, rs]) => ({ k: k, m: medir(rs), n: rs.length }));
  if (ordem) itens.sort((a, b) => ordem.indexOf(a.k) - ordem.indexOf(b.k));
  else itens.sort((a, b) => b.m.stake - a.m.stake);

  const c = cartaoCard(titulo, id);
  const grade = el('div', { class: 'ren' });
  itens.forEach(i => {
    const m = i.m;
    const bl = el('div', { class: 'ren-s' });
    bl.appendChild(el('div', { class: 'ren-c' }, [
      el('b', {}, i.k),
      el('span', { class: sinalCls(m.casa) }, din(m.casa))
    ]));
    const gg = el('div', { class: 'ren-g' });
    const cel = (r, v, cl) => gg.appendChild(el('div', {}, [el('i', {}, r), el('u', { class: cl || '' }, v)]));
    cel('Bilhetes', int(i.n));
    cel('Liquidados', int(m.n));
    cel('Apostado', din(m.stake));
    cel('Prêmios', din(m.pago));
    cel('Hold', m.n ? pcg(m.stake > 0 ? m.casa / m.stake : null) : 'N/A');
    cel('Payout', m.n ? pcg(m.stake > 0 ? m.pago / m.stake : null) : 'N/A');
    bl.appendChild(gg);
    grade.appendChild(bl);
  });
  c.appendChild(grade);
  c.appendChild(botaoCsv('esportivo', ['Grupo', 'Bilhetes', 'Liquidados', 'Apostado', 'Premios', 'GGR'],
    () => itens.map(i => [i.k, i.n, i.m.n, i.m.stake, i.m.pago, i.m.casa])));
  return c;
}

function pintaEsportivo() {
  const host = $('#telaEsportivo');
  host.innerHTML = '';
  host.appendChild(cabecalhoPainel('esportivo'));
  const F = S.fatos;
  if (!F) { host.appendChild(semDados('carregando')); return; }
  const R = recorte();
  const todos = R.simples.concat(R.multiplos);
  if (!todos.length) { host.appendChild(semDados('filtros')); return; }

  host.appendChild(el('div', { class: 'card' }, [
    el('div', { class: 'pergunta' }, 'Começa pelo que cobre toda a movimentação'),
    el('p', { class: 'base' },
      'Tipo de bilhete, número de seleções e faixa de cotação são propriedades do bilhete, ' +
      'então valem para 100% do apostado. Campeonato e mercado são propriedades da seleção, ' +
      'e só têm atribuição exata em bilhete de uma seleção — por isso vêm depois, com a base declarada.')
  ]));

  /* seletor de esporte: os que existem no período, com a contagem ao lado */
  const esportes = new Map();
  todos.forEach(r => esportes.set(r.esporte, (esportes.get(r.esporte) || 0) + r.stake));
  const ordEsp = Array.from(esportes.entries()).sort((a, b) => b[1] - a[1]);
  const selE = el('div', { class: 'seg seg-rol' });
  const botaoE = (valor, texto) => {
    const b = el('button', { class: S.fEsporte === valor ? 'on' : '' }, texto);
    b.addEventListener('click', () => { S.fEsporte = valor; guarda(); pintaTudo(); });
    return b;
  };
  selE.appendChild(botaoE('', 'Todos os esportes'));
  ordEsp.forEach(([nome, v]) => selE.appendChild(botaoE(nome, nome)));
  const ce = el('div', { class: 'card' });
  ce.appendChild(el('div', { class: 'pergunta' }, rot('esporte', 'Esporte analisado')));
  ce.appendChild(el('p', { class: 'base' },
    'Os esportes abaixo são os que aparecem nas seleções lidas no período. ' +
    'O que você escolher aqui vale para todo o painel.'));
  ce.appendChild(selE);
  host.appendChild(ce);

  /* rosca por esporte */
  const comp = cartaoCard('De onde vem o apostado, por esporte?', 'esporte');
  comp.appendChild(el('p', { class: 'base' },
    'Soma do valor apostado de cada bilhete válido do período, agrupada pelo esporte ' +
    'das suas seleções. Cada bilhete entra em um grupo só, então as fatias somam o ' +
    'apostado inteiro.'));
  const hc = el('div', {});
  comp.appendChild(hc);
  rosca(hc, ordEsp.map(([nome, v]) => ({ rotulo: nome, valor: v })),
    { centro: 'apostado no período' });
  comp.appendChild(declara('Fonte: campo sport das seleções, cruzado com o valor de ' +
    'entrada do bilhete. Bilhete que cruza esportes forma o grupo “Múltipla ' +
    'multiesporte”, em vez de ser repartido por chute. Anulados e cancelados ficam de fora.'));
  host.appendChild(comp);

  /* rosca por número de seleções */
  const compS = cartaoCard('E por número de seleções?', 'ESP-07');
  compS.appendChild(el('p', { class: 'base' },
    'Mesma soma de valor apostado, agora agrupada por quantas seleções o bilhete tem.'));
  const hs = el('div', {});
  compS.appendChild(hs);
  const porPernas = new Map();
  todos.forEach(r => {
    const k = faixaPernas(r.pernas);
    porPernas.set(k, (porPernas.get(k) || 0) + r.stake);
  });
  rosca(hs, ['1 seleção', '2 seleções', '3 seleções', '4 seleções', '5 ou mais']
    .map(k => ({ rotulo: k, valor: porPernas.get(k) || 0 })),
    { centro: 'apostado no período' });
  compS.appendChild(declara('Fonte: contagem de seleções por bilhete, somada ao valor de ' +
    'entrada. Número de seleções é propriedade do bilhete, então esta divisão cobre ' +
    'todo o apostado do período.'));
  host.appendChild(compS);

  host.appendChild(blocoDimensao('Simples ou múltipla?', 'ESP-06', todos,
    r => r.pernas <= 1 ? 'Simples' : 'Múltipla', ['Simples', 'Múltipla']));

  host.appendChild(blocoDimensao('Quantas seleções por bilhete?', 'ESP-07', todos,
    r => faixaPernas(r.pernas),
    ['1 seleção', '2 seleções', '3 seleções', '4 seleções', '5 ou mais']));

  host.appendChild(blocoDimensao('Qual faixa de cotação?', 'ESP-08', todos,
    r => faixaOdd(r.odd),
    ['até 1,50', '1,50 a 2,00', '2,00 a 3,00', '3,00 a 5,00', '5,00 a 10,00', '10,00 ou mais', 'sem cotação']));

  host.appendChild(blocoDimensao('Resultado por esporte', 'esporte', todos, r => r.esporte));

  host.appendChild(blocoDimensao('Pré-jogo, ao vivo ou misto?', 'ESP-05', todos,
    r => MODOS[r.modo] || r.modo || 'não informado'));

  /* a partir daqui, só bilhetes de uma seleção */
  const parte = todos.length ? R.simples.length / todos.length : 0;
  host.appendChild(el('div', { class: 'semfonte' }, [
    el('b', {}, 'Daqui para baixo: recorte, não o todo'),
    document.createTextNode('Campeonato e mercado só têm atribuição exata em bilhete de uma ' +
      'seleção. No período filtrado isso é ' + pcg(parte, 1) + ' dos bilhetes e ' +
      din(R.simples.reduce((t, r) => t + r.stake, 0)) + ' de ' +
      din(todos.reduce((t, r) => t + r.stake, 0)) + ' apostados. Alocar o valor de uma múltipla ' +
      'por liga exigiria um método de rateio aprovado, que ainda não existe.')
  ]));

  if (R.simples.length) {
    host.appendChild(blocoDimensao('Resultado por campeonato', 'ESP-01', R.simples, r => r.liga));
    host.appendChild(blocoDimensao('Resultado por mercado', 'ESP-03', R.simples, r => r.mercado));
  }
  host.appendChild(avisoSemFonte('promocional'));
}

/* =============================================================== 5. OPERAÇÃO */
function mediana(v) {
  if (!v.length) return null;
  const a = v.slice().sort((x, y) => x - y);
  return a[Math.floor(a.length / 2)];
}
function percentil(v, p) {
  if (!v.length) return null;
  const a = v.slice().sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor(a.length * p))];
}
function horas(ms) {
  if (ms == null) return 'N/A';
  const h = ms / 3600000;
  if (h < 1) return Math.round(ms / 60000) + ' min';
  return h.toFixed(1).replace('.', ',') + ' h';
}

function pintaOperacao() {
  const host = $('#telaOperacao');
  host.innerHTML = '';
  host.appendChild(cabecalhoPainel('operacao'));
  const F = S.fatos;
  if (!F) { host.appendChild(semDados('carregando')); return; }
  const R = recorte();
  const todos = R.simples.concat(R.multiplos);

  /* OPE-01: só bilhetes de uma seleção têm início de evento conhecido */
  const atrasos = [];
  R.simples.forEach(r => {
    if (!r.liquidado || r.liqEm == null) return;
    const p = F.partidas.get(r.matchId);
    if (!p || !p.inicio) return;
    const d = r.liqEm - Date.parse(p.inicio);
    if (!isNaN(d) && d > 0) atrasos.push(d);
  });
  const c1 = cartaoCard('Quanto tempo leva para liquidar?', 'OPE-01');
  c1.appendChild(el('div', { class: 'dest' }, [
    cartao('OPE-01', horas(mediana(atrasos)), 'mediana, ' + int(atrasos.length) + ' bilhetes'),
    cartao('OPE-01', horas(percentil(atrasos, 0.9)), 'percentil 90')
  ]));
  c1.appendChild(declara('Medido do início do evento até o campo settledAt da seleção, que é o ' +
    'instante em que a API registra a apuração. Só em bilhete de uma seleção, porque é o ' +
    'único em que o evento é identificável sem ambiguidade.'));
  host.appendChild(c1);

  /* OPE-02 */
  const agora = Date.now();
  const atrasados = [];
  F.partidas.forEach(p => {
    if (!p.inicio || !p.selPend) return;
    const d = agora - Date.parse(p.inicio);
    if (d > JANELA_JOGO) atrasados.push({ p: p, d: d });
  });
  atrasados.sort((a, b) => b.d - a.d);
  const c2 = cartaoCard('O que já devia ter sido liquidado?', 'OPE-02');
  if (!atrasados.length) {
    c2.appendChild(el('p', { class: 'base' }, 'Nenhuma partida com seleção pendente além da janela.'));
  } else {
    c2.appendChild(el('p', { class: 'base' },
      int(atrasados.length) + ' partidas começaram há mais de 4 horas e ainda têm seleção pendente.'));
    const g = el('div', { class: 'barras' });
    barras(g, atrasados.slice(0, 12).map(a => ({
      chave: a.p.id, rotulo: a.p.casa + ' × ' + a.p.fora,
      v: a.d / 3600000, texto: horas(a.d),
      sub: a.p.liga + ' · ' + int(a.p.selPend) + ' seleções pendentes'
    })), {});
    c2.appendChild(g);
  }
  host.appendChild(c2);

  /* OPE-05 */
  const canc = F.cancelados || [];
  const porUser = new Map();
  todos.forEach(r => {
    const u = porUser.get(r.user) || { emit: 0, canc: 0 };
    u.emit++; porUser.set(r.user, u);
  });
  canc.forEach(r => {
    const u = porUser.get(r.user) || { emit: 0, canc: 0 };
    u.canc++; u.emit++; porUser.set(r.user, u);
  });
  const lista = Array.from(porUser.entries())
    .map(([id, v]) => ({ id: id, nome: nomeDe('user', id), emit: v.emit, canc: v.canc,
                         taxa: v.emit > 0 ? v.canc / v.emit : null }))
    .filter(x => x.canc > 0)
    .sort((a, b) => b.taxa - a.taxa);
  const c3 = cartaoCard('Quem mais cancela?', 'OPE-05');
  c3.appendChild(el('p', { class: 'base' },
    int(canc.length) + ' bilhetes anulados ou cancelados no período, de ' +
    int(todos.length + canc.length) + ' emitidos.'));
  if (lista.length) {
    const g = el('div', { class: 'barras' });
    barras(g, lista.slice(0, 12).map(x => ({
      chave: x.id, rotulo: x.nome, v: x.taxa * 100, texto: pcg(x.taxa, 1),
      sub: int(x.canc) + ' de ' + int(x.emit) + ' bilhetes'
    })), {});
    c3.appendChild(g);
    c3.appendChild(botaoCsv('cancelamentos', ['Operador', 'Emitidos', 'Cancelados', 'Taxa'],
      () => lista.map(x => [x.nome, x.emit, x.canc, x.taxa])));
  }
  c3.appendChild(declara('Taxa alta com poucos bilhetes não é indício de nada: ' +
    'a quantidade está ao lado de cada barra. Isto seleciona casos para revisão humana, ' +
    'não aponta irregularidade.'));
  host.appendChild(c3);

  /* lançamentos de caixa */
  const c4 = cartaoCard('Lançamentos de caixa no período', 'lancamentos');
  const l = F.lancamentos;
  if (!l) {
    c4.appendChild(el('p', { class: 'base' }, 'Lançamentos indisponíveis agora.'));
  } else if (!l.length) {
    c4.appendChild(el('p', { class: 'base' }, 'Nenhum lançamento no período.'));
  } else {
    const porTipo = new Map();
    l.forEach(x => {
      const k = (x.tipo || '?') + ' · ' + (x.status || '?');
      const a = porTipo.get(k) || { n: 0, v: 0 };
      a.n++; a.v += x.valor; porTipo.set(k, a);
    });
    const g = el('div', { class: 'barras' });
    barras(g, Array.from(porTipo.entries()).sort((a, b) => b[1].v - a[1].v).map(([k, a]) => ({
      chave: k, rotulo: k, v: a.v, texto: din(a.v), sub: int(a.n) + ' lançamentos'
    })), {});
    c4.appendChild(g);
  }
  c4.appendChild(declara('Valores internos da plataforma, separados por tipo e situação. ' +
    'Não são caixa bancário e não se somam ao GGR sem regra de reconciliação.'));
  host.appendChild(c4);

  host.appendChild(avisoSemFonte('auditoria'));
}
