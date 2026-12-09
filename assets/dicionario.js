/* ============================================================================
   01Bets BI — dicionário de métricas
   Fonte única das definições. Cada número exibido no painel aponta para uma
   entrada daqui, e a entrada carrega a fórmula, a fonte e a base. Os termos
   seguem a seção 4.1 da base de conhecimento; onde a Fase 0 mostrou que a API
   não sustenta o indicador, a entrada diz isso em vez de inventar o número.
   ========================================================================== */

const DIC = {
  /* ---------------------------------------------------- 4.1 transversais */
  volume: {
    nome: 'Volume apostado',
    formula: 'Soma dos valores de aposta válidos, pela data de emissão.',
    fonte: 'Caixa (entries)',
    obs: 'Turnover, não receita. Não confundir com faturamento.'
  },
  apostadoFinalizado: {
    nome: 'Apostado finalizado',
    formula: 'Soma do valor dos bilhetes liquidados (ganhos, perdidos e encerrados antes).',
    fonte: 'Bilhetes',
    obs: 'Anulados e cancelados ficam de fora. É o denominador de hold, payout e margem.'
  },
  premios: {
    nome: 'Prêmios apurados',
    formula: 'Soma do valor creditado nos bilhetes liquidados.',
    fonte: 'Bilhetes (grossPrizeOutflow)',
    obs: 'Valor bruto, já inclui a devolução da entrada. Não é prêmio potencial.'
  },
  ggr: {
    nome: 'GGR',
    formula: 'Apostado finalizado − prêmios correspondentes.',
    fonte: 'Caixa / Bilhetes',
    obs: 'Receita bruta de jogo, antes de qualquer comissão.'
  },
  comissoes: {
    nome: 'Comissões registradas',
    formula: 'Soma das comissões de cambista, gerente e gerente de área, mais participações.',
    fonte: 'Caixa / Comissões',
    obs: 'Só as rubricas efetivamente registradas. Custos operacionais não estão aqui.'
  },
  resultado: {
    nome: 'Resultado após comissões',
    formula: 'GGR − comissões da base correspondente.',
    fonte: 'Caixa (net)',
    obs: 'Não é NGR completo nem lucro líquido contábil.'
  },
  hold: {
    nome: 'Hold bruto',
    formula: 'GGR ÷ apostado finalizado.',
    fonte: 'Derivado',
    obs: 'Denominador zero retorna N/A.'
  },
  margem: {
    nome: 'Margem após comissões',
    formula: 'Resultado após comissões ÷ apostado finalizado.',
    fonte: 'Derivado'
  },
  payout: {
    nome: 'Payout',
    formula: 'Prêmios ÷ apostado finalizado.',
    fonte: 'Derivado'
  },
  ticket: {
    nome: 'Ticket médio',
    formula: 'Volume apostado ÷ quantidade distinta de bilhetes válidos da mesma base.',
    fonte: 'Derivado',
    obs: 'Nunca divide volume de um status pela contagem de outro.'
  },
  aberto: {
    nome: 'Volume em aberto',
    formula: 'Soma do valor dos bilhetes ainda não liquidados.',
    fonte: 'Bilhetes (PENDING)',
    obs: 'Movimentação, não resultado. Fica fora de hold, payout e margem.'
  },
  exposicao: {
    nome: 'Prêmio potencial em aberto',
    formula: 'Soma de valor apostado × cotação total dos bilhetes em aberto.',
    fonte: 'Bilhetes (PENDING)',
    obs: 'Obrigação máxima se tudo se confirmasse, não perda esperada. ' +
         'A API não oferece probabilidade, então não há exposição modelada.'
  },

  ganhos: {
    nome: 'Bilhetes ganhos',
    formula: 'Bilhetes com situação WON: soma do apostado e do prêmio creditado.',
    fonte: 'Bilhetes',
    obs: 'O prêmio já inclui a devolução da entrada, então o custo líquido é prêmio menos apostado.'
  },
  perdidos: {
    nome: 'Bilhetes perdidos',
    formula: 'Bilhetes com situação LOST: soma do apostado, sem prêmio.',
    fonte: 'Bilhetes',
    obs: 'O apostado fica integralmente com a casa.'
  },
  encerrados: {
    nome: 'Encerrados antes',
    formula: 'Bilhetes com situação CASHED_OUT: soma do apostado e do valor devolvido.',
    fonte: 'Bilhetes',
    obs: 'Encerramento antecipado a pedido do apostador, antes do fim do evento.'
  },
  esporte: {
    nome: 'Esporte do bilhete',
    formula: 'Esporte das seleções do bilhete. Quando o bilhete cruza esportes, ' +
             'ele vira o grupo “Múltipla multiesporte”.',
    fonte: 'Seleções (campo sport)',
    obs: 'Classificação exata e sem dupla contagem: cada bilhete entra em um grupo só.'
  },

  /* ------------------------------------------------------------ comercial */
  'COM-01': {
    nome: 'Evolução de volume, bilhetes e ticket médio',
    formula: 'Volume e quantidade por semana; ticket = volume ÷ bilhetes.',
    fonte: 'Caixa, por semana'
  },
  'COM-02': {
    nome: 'Crescimento semanal',
    formula: '(atual − anterior) ÷ anterior, e a diferença em reais.',
    fonte: 'Derivado',
    obs: 'Variação a partir de zero marca retomada de atividade, não percentual.'
  },
  'COM-04': {
    nome: 'Maiores quedas e crescimentos',
    formula: 'Diferença de volume em reais entre dois períodos comparáveis, por operador.',
    fonte: 'Resultado por usuário',
    obs: 'O percentual vem ao lado da base anterior, para não dar peso a base pequena.'
  },
  'COM-08': {
    nome: 'Concentração comercial',
    formula: 'Participação dos maiores no volume total; HHI = soma das participações ao quadrado.',
    fonte: 'Resultado por usuário'
  },
  'COM-14': {
    nome: 'Decomposição da variação de volume',
    formula: 'ΔV = (Q₁−Q₀)×T₀ + Q₁×(T₁−T₀), com Q = bilhetes e T = ticket médio.',
    fonte: 'Derivado',
    obs: 'Decomposição exata e aritmética. Não afirma causa.'
  },

  /* -------------------------------------------------------- rentabilidade */
  'REN-01': {
    nome: 'Absorção do GGR por comissões',
    formula: 'Comissões ÷ GGR, apenas quando o GGR é positivo.',
    fonte: 'Derivado',
    obs: 'GGR ≤ 0 retorna base não aplicável.'
  },
  'REN-02': {
    nome: 'Margem de equilíbrio observada',
    formula: 'Comissões ÷ apostado finalizado.',
    fonte: 'Derivado',
    obs: 'Hold bruto necessário para cobrir as comissões já apuradas. Não é equilíbrio contábil.'
  },
  'REN-03': {
    nome: 'Desvio da margem de equilíbrio',
    formula: 'Hold bruto − margem de equilíbrio, em pontos percentuais.',
    fonte: 'Derivado'
  },
  'REN-05': {
    nome: 'Frequência de períodos negativos',
    formula: 'Períodos completos com resultado após comissões < 0 ÷ períodos completos.',
    fonte: 'Derivado'
  },
  'REN-10': {
    nome: 'Série histórica de payout',
    formula: 'Prêmios ÷ apostado finalizado, por período.',
    fonte: 'Derivado'
  },
  'REN-12': {
    nome: 'Ponte de resultado',
    formula: 'Δresultado = Δvolume − Δprêmios − Δcomissões.',
    fonte: 'Derivado',
    obs: 'Explica a diferença aritmética entre dois períodos, sem atribuição causal.'
  },

  /* ------------------------------------------------------------ esportivo */
  'ESP-06': {
    nome: 'Simples, dupla e múltipla',
    formula: 'Volume, bilhetes, ticket, payout e margem por tipo de bilhete.',
    fonte: 'Bilhetes e seleções',
    obs: 'Cobre toda a movimentação: o tipo é propriedade do bilhete, não da seleção.'
  },
  'ESP-07': {
    nome: 'Resultado por número de seleções',
    formula: 'Bilhetes agrupados em 1, 2, 3, 4 e 5 ou mais.',
    fonte: 'Bilhetes e seleções',
    obs: 'Cobertura total, pelo mesmo motivo.'
  },
  'ESP-08': {
    nome: 'Resultado por faixa de cotação',
    formula: 'Bilhetes agrupados por faixas fixas de cotação total.',
    fonte: 'Bilhetes'
  },
  'ESP-05': {
    nome: 'Pré-jogo, ao vivo e misto',
    formula: 'Mesmos indicadores por modo de aposta.',
    fonte: 'Bilhetes (mode)'
  },
  'ESP-01': {
    nome: 'Rentabilidade histórica por campeonato',
    formula: 'GGR, volume liquidado, margem e amostra por liga.',
    fonte: 'Seleções, só de bilhetes de uma seleção',
    obs: 'Atribuição exata só existe em bilhete de uma seleção. Na amostra medida, ' +
         'isso é cerca de 5% dos bilhetes: leia como recorte, não como o todo.'
  },
  'ESP-03': {
    nome: 'Resultado por mercado',
    formula: 'Mesmos indicadores por mercado.',
    fonte: 'Seleções, só de bilhetes de uma seleção',
    obs: 'Mesma ressalva de atribuição das múltiplas.'
  },

  /* ------------------------------------------------------------- operação */
  'OPE-01': {
    nome: 'Tempo de liquidação',
    formula: 'Instante da liquidação menos o início do evento; mediana e percentis.',
    fonte: 'Bilhetes (updatedAt) e seleções (commenceTime)',
    obs: 'updatedAt é a última mudança do bilhete, usada como instante da liquidação.'
  },
  'OPE-02': {
    nome: 'Bilhetes com liquidação atrasada',
    formula: 'Bilhetes em aberto cujo evento já terminou há mais do que a janela definida.',
    fonte: 'Bilhetes e seleções'
  },
  'OPE-05': {
    nome: 'Cancelamentos por operador',
    formula: 'Bilhetes cancelados ou anulados ÷ bilhetes emitidos no período, por operador.',
    fonte: 'Bilhetes'
  },
  'OPE-06': {
    nome: 'Cancelamentos próximos ao início',
    formula: 'Distribuição do tempo entre o cancelamento e o início do evento.',
    fonte: 'Bilhetes e seleções'
  },
  lancamentos: {
    nome: 'Lançamentos de caixa',
    formula: 'Entradas e saídas registradas entre operadores, por tipo e situação.',
    fonte: 'Lançamentos',
    obs: 'Valor interno da plataforma, não caixa bancário. Na amostra lida, ' +
         'todos eram adiantamentos: não há depósito, saque nem saldo de abertura.'
  }
};

/* indicadores que a Fase 0 mostrou não terem fonte na API */
const SEM_FONTE = {
  risco: 'A API não expõe probabilidade, exposição modelada, alertas nem casos de ' +
         'integridade. Os indicadores RIS-01 a RIS-14 dependem de fonte ainda não disponível.',
  promocional: 'Os bilhetes não trazem categoria promocional. PRO-01 a PRO-09 dependem ' +
               'de fonte ainda não disponível.',
  auditoria: 'Não há trilha de auditoria, fila de solicitações nem telemetria na API. ' +
             'OPE-03, OPE-04, OPE-07 a OPE-10 e OPE-13 a OPE-15 dependem de fonte ainda não disponível.',
  custos: 'Custos operacionais, ajuda de custo, internet fixa, metas e participação ' +
          'societária vivem na planilha, não na API. Sem importá-la não há lucro real.'
};

/* ---------------------------------------------------- rótulo com definição */
function verbete(id) { return DIC[id] || null; }
function textoVerbete(id) {
  const v = verbete(id);
  if (!v) return '';
  return v.nome + '. ' + v.formula + ' Fonte: ' + v.fonte + '.' + (v.obs ? ' ' + v.obs : '');
}
/* rótulo clicável: toca e abre a definição, a fórmula e a fonte */
function rot(id, texto) {
  const v = verbete(id);
  const n = el('button', { class: 'verb', title: textoVerbete(id) },
    [document.createTextNode(texto || (v ? v.nome : id)), el('i', {}, 'i')]);
  n.addEventListener('click', e => { e.stopPropagation(); abreVerbete(id); });
  return n;
}
function abreVerbete(id) {
  const v = verbete(id);
  if (!v) return;
  const f = $('#verbete');
  f.innerHTML = '';
  f.appendChild(el('div', { class: 'vb-c' }, [
    el('h3', {}, v.nome),
    el('p', { class: 'vb-f' }, v.formula),
    el('p', { class: 'vb-o' }, 'Fonte: ' + v.fonte),
    v.obs ? el('p', { class: 'vb-o' }, v.obs) : null,
    el('button', { class: 'btn', onclick: () => f.classList.remove('on') }, 'Fechar')
  ].filter(Boolean)));
  f.classList.add('on');
}
/* tocar fora fecha */
document.addEventListener('click', e => {
  const f = $('#verbete');
  if (f && e.target === f) f.classList.remove('on');
});
function avisoSemFonte(qual) {
  return el('div', { class: 'semfonte' }, [
    el('b', {}, 'Sem fonte na API'),
    document.createTextNode(SEM_FONTE[qual] || '')
  ]);
}

/* ------------------------------------------------------- tabela exportável */
function csv(nome, cabecalho, linhas) {
  const esc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const t = [cabecalho.map(esc).join(';')]
    .concat(linhas.map(l => l.map(esc).join(';'))).join('\r\n');
  const b = new Blob(['﻿' + t], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(b);
  a.download = nome + '.csv';
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function botaoCsv(nome, cabecalho, obterLinhas) {
  return el('button', { class: 'btn exp', onclick: () => csv(nome, cabecalho, obterLinhas()) },
    'Exportar CSV');
}

/* ===================================================== explicação das abas */
const PAINEIS = {
  executiva: {
    nome: 'Visão executiva',
    resumo: 'O retrato do período inteiro em uma tela: quanto entrou, quanto saiu em ' +
            'prêmios, o que sobrou antes e depois das comissões, e o que ainda está em jogo.',
    responde: ['Quanto se apostou e quantos bilhetes foram emitidos?',
               'Quanto do apostado virou prêmio e quanto ficou como GGR?',
               'O que sobrou depois das comissões registradas?',
               'Qual a obrigação máxima dos bilhetes ainda em aberto?'],
    fontes: 'Bilhetes e seleções, para volume, prêmios e GGR. Resumo do Caixa, para ' +
            'comissões e resultado. São bases distintas e aparecem separadas.',
    cuidado: 'Não há lucro real aqui: custos operacionais vivem na planilha, não na API.'
  },
  analises: {
    nome: 'Análises',
    resumo: 'A sala de análise: a formação do resultado passo a passo, os indicadores de ' +
            'rentabilidade, a composição da carteira, quem movimenta, onde se ganha e se perde, ' +
            'e quando a banca gira.',
    responde: ['Como o resultado se formou, etapa por etapa?',
               'Quanto a casa retém e quanto devolve?',
               'Quem movimenta e com que margem?',
               'Quais campeonatos, mercados e faixas de cotação dão e tiram?',
               'Em que dia e hora a banca movimenta mais?'],
    fontes: 'Bilhetes e seleções para tudo que é por aposta; resumo do Caixa para as comissões.',
    cuidado: 'Margem alta com poucos bilhetes é ruído. Campeonato e mercado só têm atribuição ' +
             'exata em bilhete de uma seleção, e a base vem escrita em cada bloco.'
  },
  comercial: {
    nome: 'Comercial e rede',
    resumo: 'A atividade da rede ao longo de seis semanas: para onde o volume está indo, ' +
            'quem puxa para cima, quem puxa para baixo e o quanto a operação depende de poucos.',
    responde: ['O volume está crescendo ou caindo?',
               'A mudança veio de mais bilhetes ou de bilhete maior?',
               'Quais operadores explicam a variação?',
               'Quão concentrada está a rede?'],
    fontes: 'Resumo do Caixa, uma leitura por semana. Resultado por usuário, para os rankings.',
    cuidado: 'A API limita 31 dias por consulta e não guarda histórico: a série de seis ' +
             'semanas é montada semana a semana e guardada neste aparelho.'
  },
  rentabilidade: {
    nome: 'Rentabilidade',
    resumo: 'Se a operação se paga. Hold, payout, quanto as comissões consomem do GGR e ' +
            'qual margem a semana precisaria ter só para cobrir as comissões já apuradas.',
    responde: ['Quanto do GGR as comissões consumiram?',
               'Que hold a semana precisaria ter para empatar com as comissões?',
               'Com que frequência a semana fecha negativa?',
               'O que explica a diferença entre as duas últimas semanas?'],
    fontes: 'A mesma série semanal do painel Comercial.',
    cuidado: 'Equilíbrio aqui é observado, não contábil: considera só as comissões ' +
             'registradas na API. Semanas em andamento não se comparam às fechadas.'
  },
  esportivo: {
    nome: 'Esportivo e produtos',
    resumo: 'Onde o dinheiro é ganho e perdido no jogo. Começa pelo que cobre toda a ' +
            'movimentação e só depois desce para campeonato e mercado, com a base declarada.',
    responde: ['Simples ou múltipla rende mais?',
               'Qual faixa de cotação dá resultado?',
               'Pré-jogo ou ao vivo?',
               'Quais campeonatos e mercados são deficitários?'],
    fontes: 'Bilhetes, para tipo, número de seleções e cotação. Seleções, para campeonato ' +
            'e mercado.',
    cuidado: 'O dinheiro está no bilhete e o campeonato está na seleção. Só o bilhete de ' +
             'uma seleção permite atribuição exata — por isso a base de cada bloco vem escrita.'
  },
  operacao: {
    nome: 'Operação',
    resumo: 'A qualidade do processo: o que demora a liquidar, o que já passou da hora, ' +
            'quem cancela mais e o que se movimenta no caixa entre operadores.',
    responde: ['Quanto tempo leva para liquidar um bilhete?',
               'O que já devia ter sido liquidado e não foi?',
               'Quem cancela acima do normal?',
               'O que se movimentou no caixa?'],
    fontes: 'Bilhetes, seleções e lançamentos de caixa.',
    cuidado: 'Não há trilha de auditoria na API: isto seleciona casos para revisão humana, ' +
             'não aponta irregularidade.'
  }
};

function cabecalhoPainel(chave) {
  const p = PAINEIS[chave];
  if (!p) return el('div');
  const n = el('div', { class: 'painel-cab' });
  const h = el('h2', {});
  h.appendChild(document.createTextNode(p.nome));
  const b = el('button', { class: 'verb', title: p.resumo }, el('i', {}, 'i'));
  b.addEventListener('click', () => abrePainel(chave));
  h.appendChild(b);
  n.appendChild(h);
  n.appendChild(el('p', {}, p.resumo));
  n.appendChild(el('div', { class: 'fontes' }, 'Fontes: ' + p.fontes));
  return n;
}
function abrePainel(chave) {
  const p = PAINEIS[chave];
  if (!p) return;
  const f = $('#verbete');
  f.innerHTML = '';
  f.appendChild(el('div', { class: 'vb-c' }, [
    el('h3', {}, p.nome),
    el('p', { class: 'vb-f' }, p.resumo),
    el('p', { class: 'vb-o' }, 'Responde:'),
    el('ul', { class: 'vb-l' }, p.responde.map(r => el('li', {}, r))),
    el('p', { class: 'vb-o' }, 'Fontes: ' + p.fontes),
    el('p', { class: 'vb-o' }, 'Atenção: ' + p.cuidado),
    el('button', { class: 'btn', onclick: () => f.classList.remove('on') }, 'Fechar')
  ]));
  f.classList.add('on');
}
