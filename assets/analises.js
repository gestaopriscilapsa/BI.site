/* ============================================================================
   01Bets BI — Análises
   Uma tela densa, no estilo de um relatório de BI: cada gráfico responde uma
   pergunta gerencial, e todos obedecem aos mesmos filtros do painel.
   Nada aqui é estimado: tudo sai dos bilhetes, seleções e Caixa já validados.
   ========================================================================== */

const DIAS_SEM = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

function cardA(titulo, verbete, base) {
  const c = el('div', { class: 'card' });
  c.appendChild(el('div', { class: 'pergunta' }, verbete ? rot(verbete, titulo) : titulo));
  if (base) c.appendChild(el('p', { class: 'base' }, base));
  return c;
}
function host(c) { const h = el('div', {}); c.appendChild(h); return h; }

function pintaAnalises() {
  const alvo = $('#telaAnalises');
  alvo.innerHTML = '';
  alvo.appendChild(cabecalhoPainel('analises'));
  const F = S.fatos;
  if (!F) { alvo.appendChild(carregandoComForma()); return; }

  const R = recorte();
  const todos = R.simples.concat(R.multiplos);
  if (!todos.length) { alvo.appendChild(semMovimento()); return; }
  const m = medir(todos);
  const volume = todos.reduce((t, r) => t + r.stake, 0);
  const abertos = todos.filter(r => !r.liquidado);

  const cmd = el('div', { class: 'cmd' });
  const c1 = el('div', { class: 'col' }), c2 = el('div', { class: 'col' }), c3 = el('div', { class: 'col' });
  cmd.appendChild(c1); cmd.appendChild(c2); cmd.appendChild(c3);
  alvo.appendChild(cmd);

  /* ---------------------------------- 1. ponte: como o resultado se forma */
  const cp = cardA('Como o resultado se forma', 'ggr',
    'Cada barra parte de onde a anterior terminou. Azul é total, verde entra, vermelho sai.');
  const hp = host(cp);
  cp.appendChild(declara('Apostado finalizado e prêmios vêm dos bilhetes liquidados. ' +
    'As comissões vêm do Caixa e entram abaixo, quando o resumo responder.'));
  c1.appendChild(cp);
  cascata(hp, [
    { rotulo: 'Apostado', valor: m.stake, total: true },
    { rotulo: 'Prêmios', valor: -m.pago },
    { rotulo: 'GGR', valor: m.casa, total: true }
  ], { titulo: 'Formação do resultado' });
  resumoPeriodo().then(res => {
    if (!res) return;
    cascata(hp, [
      { rotulo: 'Apostado', valor: res.volume - res.aberto, total: true },
      { rotulo: 'Prêmios', valor: -res.premios },
      { rotulo: 'GGR', valor: res.ggr, total: true },
      { rotulo: 'Comissões', valor: -res.comissoes },
      { rotulo: 'Resultado', valor: res.liquido, total: true }
    ], { titulo: 'Formação do resultado, pelo Caixa' });
  });

  /* ---------------------------------- 2. três medidores de proporção */
  const cm = cardA('Os três indicadores de rentabilidade', 'hold',
    'Hold é o que a casa retém, payout é o que volta ao apostador, e os dois somam 100%.');
  const grade = el('div', { class: 'tres' });
  cm.appendChild(grade);
  const hold = m.stake > 0 ? m.casa / m.stake : null;
  const pay = m.stake > 0 ? m.pago / m.stake : null;
  [['Hold bruto', hold, '#86ad22'], ['Payout', pay, CORES[2]]].forEach(([rotulo, v, cc]) => {
    const h = el('div', {});
    grade.appendChild(el('div', {}, h));
    if (v == null) { h.appendChild(semDados('filtros')); return; }
    medidor(h, [
      { rotulo: rotulo, valor: Math.max(0, v), cor: cc },
      { rotulo: 'resto', valor: Math.max(0, 1 - Math.max(0, v)), cor: 'var(--sf3)' }
    ], { centro: pcg(v), rotulo: rotulo.toLowerCase(), fmt: x => pcg(x) });
  });
  cm.appendChild(declara('Com GGR negativo o hold fica negativo e o arco mostra zero: ' +
    'os prêmios superaram o apostado liquidado no período.'));
  c1.appendChild(cm);

  /* ---------------------------------- 3. composição por tipo e por cotação */
  const porPernas = new Map(), porOdd = new Map();
  todos.forEach(r => {
    const k = faixaPernas(r.pernas);
    porPernas.set(k, (porPernas.get(k) || 0) + r.stake);
    const f = faixaOdd(r.odd);
    porOdd.set(f, (porOdd.get(f) || 0) + r.stake);
  });
  const ct = cardA('Composição da carteira', 'ESP-07',
    'Apostado por número de seleções. Cobre todo o período: é propriedade do bilhete.');
  rosca(host(ct), ['1 seleção', '2 seleções', '3 seleções', '4 seleções', '5 ou mais']
    .map(k => ({ rotulo: k, valor: porPernas.get(k) || 0 })), { centro: 'apostado' });
  c1.appendChild(ct);

  /* ---------------------------------- 4. ranking por cambista */
  const porUser = new Map();
  todos.forEach(r => {
    const u = nomeDe('user', r.user);
    const a = porUser.get(u) || { stake: 0, casa: 0, n: 0, liq: 0 };
    a.stake += r.stake; a.n++;
    if (r.liquidado) { a.casa += r.stake - r.pago; a.liq += r.stake; }
    porUser.set(u, a);
  });
  const ordU = Array.from(porUser.entries()).sort((a, b) => b[1].stake - a[1].stake);
  const cu = cardA('Quem movimenta a rede', 'COM-04',
    'Volume apostado por cambista, do maior para o menor, com o resultado da casa ao lado.');
  const hu = host(cu);
  barras(hu, ordU.slice(0, 12).map(([u, a]) => ({
    chave: u, rotulo: u, v: a.stake, texto: din(a.stake),
    sub: int(a.n) + ' bilhetes · casa ' + din(a.casa)
  })), {});
  cu.appendChild(botaoCsv('cambistas',
    ['Cambista', 'Bilhetes', 'Apostado', 'Apostado liquidado', 'Resultado casa'],
    () => ordU.map(([u, a]) => [u, a.n, a.stake, a.liq, a.casa])));
  c2.appendChild(cu);

  /* ---------------------------------- 5. matriz volume × margem */
  const cd = cardA('Matriz volume × margem', 'REN-09',
    'Cada bolha é um cambista: à direita quem movimenta mais, acima quem deixa mais margem. ' +
    'O tamanho é a quantidade de bilhetes.');
  const hd = host(cd);
  dispersao(hd, ordU.filter(([, a]) => a.liq >= 1).map(([u, a]) => ({
    rotulo: u, x: a.liq, y: a.liq > 0 ? a.casa / a.liq * 100 : 0, peso: a.n,
    sub: int(a.n) + ' bilhetes'
  })), { rotuloX: 'apostado liquidado', titulo: 'Volume contra margem por cambista' });
  cd.appendChild(declara('Margem alta com poucos bilhetes é ruído, não desempenho: ' +
    'o tamanho da bolha existe para você não confundir os dois. ' +
    'Nenhum quadrante aqui é juízo sobre a pessoa.'));
  c2.appendChild(cd);

  /* ---------------------------------- 6. mapa de calor dia × hora */
  const linhasDia = [], mapa = new Map();
  todos.forEach(r => {
    if (r.horaAposta == null) return;
    const d = new Date(r.dia + 'T12:00:00').getDay();
    const k = d + '|' + r.horaAposta;
    mapa.set(k, (mapa.get(k) || 0) + r.stake);
  });
  const diasPresentes = Array.from(new Set(todos.map(r => new Date(r.dia + 'T12:00:00').getDay())))
    .sort((a, b) => a - b);
  const horas = []; for (let h = 0; h < 24; h++) horas.push(String(h).padStart(2, '0'));
  const vals = diasPresentes.map(d => horas.map((h, i) => mapa.get(d + '|' + i) || 0));
  const ch = cardA('Quando a banca movimenta', 'volume',
    'Apostado por dia da semana e hora de emissão. Serve para decidir escala e horário.');
  calor(host(ch), diasPresentes.map(d => DIAS_SEM[d].slice(0, 3)), horas, vals,
    { titulo: 'Volume por dia e hora' });
  c2.appendChild(ch);

  /* ---------------------------------- 7. campeonatos e mercados */
  const porLiga = new Map(), porMerc = new Map();
  R.simples.forEach(r => {
    const a = porLiga.get(r.liga) || { stake: 0, casa: 0, n: 0 };
    a.stake += r.stake; a.n++; if (r.liquidado) a.casa += r.stake - r.pago;
    porLiga.set(r.liga, a);
    const b = porMerc.get(r.mercado) || { stake: 0, casa: 0, n: 0 };
    b.stake += r.stake; b.n++; if (r.liquidado) b.casa += r.stake - r.pago;
    porMerc.set(r.mercado, b);
  });
  const parte = todos.length ? R.simples.length / todos.length : 0;
  const cc = cardA('Campeonatos que dão e que tiram', 'ESP-01',
    'Resultado da casa por campeonato. Verde à direita do eixo é lucro, vermelho à esquerda é perda.');
  const hc = host(cc);
  const ligas = Array.from(porLiga.entries()).sort((a, b) => b[1].casa - a[1].casa);
  barras(hc, ligas.slice(0, 7).concat(ligas.slice(-5).filter(x => x[1].casa < 0))
    .filter((x, i, l) => l.findIndex(y => y[0] === x[0]) === i)
    .map(([k, a]) => ({ chave: k, rotulo: k, v: a.casa, texto: din(a.casa),
      sub: int(a.n) + ' bilhetes · apostado ' + din(a.stake) })), { sinal: true });
  cc.appendChild(declara('Base: bilhetes de uma seleção, ' + pcg(parte, 1) + ' dos bilhetes do ' +
    'período. A plataforma rateia o valor das múltiplas entre as ligas; enquanto esse rateio não ' +
    'estiver implementado aqui, leia isto como recorte.'));
  c3.appendChild(cc);

  const cmk = cardA('Mercados que dão e que tiram', 'ESP-03',
    'Mesmo corte, por tipo de mercado.');
  const hmk = host(cmk);
  const mercs = Array.from(porMerc.entries()).sort((a, b) => b[1].casa - a[1].casa);
  barras(hmk, mercs.slice(0, 7).concat(mercs.slice(-5).filter(x => x[1].casa < 0))
    .filter((x, i, l) => l.findIndex(y => y[0] === x[0]) === i)
    .map(([k, a]) => ({ chave: k, rotulo: k, v: a.casa, texto: din(a.casa),
      sub: int(a.n) + ' bilhetes' })), { sinal: true });
  c3.appendChild(cmk);

  /* ---------------------------------- 8. faixa de cotação */
  const cfx = cardA('Resultado por faixa de cotação', 'ESP-08',
    'Cotação total do bilhete. Cobre todo o período.');
  const FX = ['até 1,50', '1,50 a 2,00', '2,00 a 3,00', '3,00 a 5,00', '5,00 a 10,00',
              '10,00 ou mais', 'sem cotação'];
  const porFx = new Map();
  todos.forEach(r => {
    const k = faixaOdd(r.odd);
    const a = porFx.get(k) || { stake: 0, casa: 0, n: 0 };
    a.stake += r.stake; a.n++; if (r.liquidado) a.casa += r.stake - r.pago;
    porFx.set(k, a);
  });
  barras(host(cfx), FX.filter(k => porFx.has(k)).map(k => {
    const a = porFx.get(k);
    return { chave: k, rotulo: k, v: a.casa, texto: din(a.casa),
             sub: int(a.n) + ' bilhetes · apostado ' + din(a.stake) };
  }), { sinal: true });
  c3.appendChild(cfx);

  /* ---------------------------------- 9. em aberto e obrigação */
  const co = cardA('O que ainda está em jogo', 'exposicao',
    'Bilhetes sem desfecho, com o prêmio potencial se todos se confirmassem.');
  const potencial = abertos.reduce((t, r) => t + (r.odd != null ? r.stake * r.odd : r.stake), 0);
  co.appendChild(el('div', { class: 'ren-g' }, [
    el('div', {}, [el('i', {}, 'Bilhetes em aberto'), el('u', {}, int(abertos.length))]),
    el('div', {}, [el('i', {}, 'Já apostado'),
      el('u', {}, din(abertos.reduce((t, r) => t + r.stake, 0)))]),
    el('div', {}, [el('i', {}, 'Obrigação máxima'), el('u', {}, din(potencial))])
  ]));
  co.appendChild(declara('A soma é o cenário em que tudo se confirma ao mesmo tempo. ' +
    'Não é perda esperada: a API não oferece probabilidade, então não há exposição modelada.'));
  c3.appendChild(co);

  alvo.appendChild(avisoSemFonte('custos'));
}
