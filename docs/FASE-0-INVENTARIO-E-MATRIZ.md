# 01Bets BI — Fase 0: inventário técnico, contrato de dados e matriz de acesso

Documento complementar à *Base de conhecimento e diretrizes de desenvolvimento*.
Cobre os itens 2 e 3 da Fase 0 do roadmap: mapear o que a API realmente entrega e
classificar cada indicador do backlog por disponibilidade.

Base de evidência: chamadas de leitura à API de analytics da 01Bets através do proxy
autorizado, entre 01/12 e 08/12/2026. Nenhuma escrita foi executada. Nenhum token,
senha ou cabeçalho aparece neste documento.

---

## 1. Superfície real da API

Endereço base: `/api/analytics/v1`. Autenticação Bearer. Somente GET.

A própria API enumera seus recursos de lista ao recusar um caminho inválido
(`VALIDATION_ERROR`, "expected one of"). São **seis**:

| Recurso | Grão | Serve para |
|---|---|---|
| `users` | cadastro | nome, id e hierarquia dos operadores |
| `tickets` | bilhete | dinheiro: entrada, prêmio, comissão de prêmio, odd total, status |
| `ticket-selections` | seleção | esporte: partida, liga, mercado, seleção, linha, cotação, status |
| `cash-entries` | lançamento de caixa | movimentação entre operadores |
| `commissions` | comissão apurada | custo de rede registrado |
| `closings` | fechamento | consolidação por período |

Recursos agregados confirmados: `context`, `financial-summary`, `user-balances`,
e sub-recursos de `closings` e `commissions`.

**Não existem na API**: risco e exposição, auditoria, alertas, promoções,
solicitações, partidas como entidade própria, ligas como entidade própria,
telemetria técnica e proteção do apostador. Isso não significa que a plataforma
não os tenha — significa que não chegam por esta porta.

### 1.1 Contrato de leitura

| Aspecto | Observado |
|---|---|
| Paginação | cursor; resposta traz `hasMore` e `nextCursor` |
| Página | `pageSize` máximo 1000 |
| Janela | intervalo máximo de 31 dias por consulta; períodos maiores exigem fatiamento |
| Limite de taxa | HTTP 429 `ANALYTICS_RATE_LIMITED` sob carga; exige espera progressiva |
| Teto de registros | não observado; 27.549 seleções lidas em um único dia sem corte |
| Filtros de `ticket-selections` | `from`, `to`, `pageSize`, `cursor`, `userId`, `status`, `market`, `league`, `sport` |
| Ausência relevante | não há filtro por `ticketId` em `ticket-selections` |

### 1.2 Semântica do dinheiro (verificada, não presumida)

| Campo | Significado |
|---|---|
| `stake` | valor de entrada do bilhete |
| `grossPrizeOutflow` | prêmio creditado, **já incluída a devolução da entrada** |
| `prizeCommissionAmount` | comissão retida sobre o prêmio |
| `netPlayerPayout` | `grossPrizeOutflow` menos a comissão de prêmio |
| `totalOdds` | cotação total do bilhete |
| `createdAt` / `updatedAt` | emissão e última mudança; `updatedAt` serve como instante de liquidação (100% dos liquidados na amostra) |

Status liquidados: `WON`, `LOST`, `CASHED_OUT`. Fora do universo: `CANCELLED`, `VOIDED`.
Em aberto: `PENDING`.

### 1.3 Três limitações estruturais que condicionam todo o resto

**a) Atribuição de múltiplas.** O dinheiro vive no bilhete; liga, mercado e partida
vivem na seleção. Em amostra limpa de 467 bilhetes, **5,4% eram simples** e a média
foi de 7,65 seleções por bilhete. Logo, qualquer análise que exija atribuir valor a um
mercado ou campeonato sem regra de rateio cobre cerca de 5% da movimentação. Essa é a
razão de o BI separar duas tabelas de fatos e rotular explicitamente a base de cada
gráfico.

**b) Ao vivo é limitado.** `score` vem vazio durante o jogo; `finalScore` só aparece
após a liquidação; não há minuto de jogo. `isLive` marca aposta ao vivo, não jogo ao
vivo. Portanto "ao vivo" no BI significa acompanhamento de exposição e liquidação, não
acompanhamento de partida.

**c) Caixa não é banca.** Em 30 dias, os 110 lançamentos de caixa eram **todos do tipo
`ADVANCE`**, com 34 transferências e status `APPROVED`/`VOIDED`. Não há depósito,
saque nem saldo de abertura. Não existe campo de unidade em lugar nenhum: unidade é
conversão declarada pelo usuário.

---

## 2. Matriz de acesso por indicador

Classificação: **Disponível** (campo direto), **Calculável** (derivável do que a API
entrega), **Parcial** (derivável com perda de cobertura ou regra a validar),
**Indisponível por API** (nenhum recurso da API sustenta o indicador).

Onde a base de conhecimento dizia "Calculável" e aqui aparece outra coisa, a mudança
vem do que a API demonstrou, não de opinião.

### 2.1 Comercial e rede (COM)

| ID | Classificação | Observação |
|---|---|---|
| COM-01 a COM-05 | Calculável | `tickets` + `users`; ticket médio = volume / quantidade |
| COM-06, COM-07 | Calculável | "ativo" = com emissão válida no período; definição a registrar no dicionário |
| COM-08 | Calculável | concentração e HHI sobre volume por operador |
| COM-09, COM-11, COM-12 | Parcial | exigem histórico contínuo; a janela de 31 dias obriga acumulação própria |
| COM-10 | Calculável | elegibilidade = cadastro ativo em `users` |
| COM-13 | Indisponível por API | não há pré-bilhete como entidade |
| COM-14, COM-15 | Calculável | decomposição aritmética sobre séries já calculáveis |

### 2.2 Rentabilidade (REN)

| ID | Classificação | Observação |
|---|---|---|
| REN-01 a REN-06 | Calculável | GGR = apostado liquidado − prêmios; comissões de `commissions` |
| REN-07, REN-08, REN-09 | Parcial | dependem da hierarquia gerente→cambista; `users` precisa ser validado quanto ao vínculo |
| REN-10, REN-12 | Calculável | payout e ponte de resultado |
| REN-11 | Calculável | comissão sobre volume liquidado |
| REN-13 | Calculável | `PENDING` com `stake` somado |

### 2.3 Esportivo e produtos (ESP)

| ID | Classificação | Observação |
|---|---|---|
| ESP-01, ESP-02, ESP-03 | Parcial | só com bilhetes simples a atribuição é exata: ~5% do volume. Com rateio, exige regra aprovada |
| ESP-04 | Parcial | `sport` existe na seleção; múltiplas multiesporte continuam sem rateio |
| ESP-05 | Calculável | `mode` e `isLive` disponíveis no bilhete |
| ESP-06, ESP-07 | Calculável | contagem de seleções por bilhete é exata, inclusive para múltiplas |
| ESP-08 | Calculável | `totalOdds` presente |
| ESP-09 | Calculável | por modalidade, com a mesma ressalva de múltiplas |
| ESP-10 | Indisponível por API | não há marca de apuração manual |

**Consequência prática:** ESP-06, ESP-07 e ESP-08 são os indicadores esportivos que
cobrem 100% da movimentação. São eles que devem liderar a Fase 2, não a análise por
liga.

### 2.4 Risco e integridade (RIS)

| ID | Classificação |
|---|---|
| RIS-01 a RIS-14 | **Indisponível por API** |

Nenhum recurso de probabilidade, exposição modelada, alerta, caso de integridade ou
proteção do apostador existe na API. O que é construível sem modelo é apenas
**exposição contábil em aberto**: soma de `stake` e prêmio potencial
(`stake` × `totalOdds`) dos bilhetes `PENDING`, com o aviso de que a soma não é perda
conjunta. Isso cobre parcialmente a intenção de RIS-02 e RIS-04, e nada mais.

### 2.5 Operação e auditoria (OPE)

| ID | Classificação | Observação |
|---|---|---|
| OPE-01, OPE-02 | Calculável | `updatedAt` − `commenceTime` da última seleção; definição de referência a registrar |
| OPE-05, OPE-06 | Calculável | `CANCELLED`/`VOIDED` por operador e por distância do início |
| OPE-11 | Parcial | prêmio apurado existe; "pago" não se distingue de "creditado" |
| OPE-12 | Parcial | `CASHED_OUT` identificável; devoluções não têm tipo próprio |
| OPE-03, OPE-04, OPE-07, OPE-09, OPE-10 | Indisponível por API | exigem trilha de auditoria |
| OPE-08, OPE-13, OPE-14, OPE-15 | Indisponível por API | exigem fila de solicitações, telemetria e atendimento |

### 2.6 Promocional (PRO)

| ID | Classificação |
|---|---|
| PRO-01 a PRO-08 | Indisponível por API |
| PRO-09 | Indisponível, e não implementável com os dados atuais |

Não há categoria promocional nos bilhetes. `creationMethod` e `placementChannel`
descrevem origem técnica, não produto promocional. Tratar origem como promoção seria
inventar o indicador.

### 2.7 Custos e lucro real

Custos operacionais, ajuda de custo, comissões de gerência fora de `commissions`,
internet fixa, metas e participação societária **não existem na API**. Vivem na
planilha `Base Cambistas` / `Base Gerentes`. O lucro real depende de importação dessa
planilha — é o único indicador central do projeto que não pode ser resolvido dentro da
API.

---

## 3. Leitura do resultado

| Faixa | Itens | Proporção |
|---|---|---|
| Calculável hoje, cobertura total | COM (maioria), REN (maioria), ESP-05 a ESP-09, OPE-01/02/05/06 | cerca de metade do backlog |
| Parcial, com perda de cobertura ou regra a validar | ESP-01 a ESP-04, REN-07 a REN-09, COM-09/11/12, OPE-11/12 | cerca de um quarto |
| Indisponível por API | RIS inteiro, PRO inteiro, boa parte de OPE, COM-13, ESP-10 | cerca de um quarto |

Os backlogs de risco, promoção e auditoria não são descartados: ficam marcados como
dependentes de fonte ainda não disponível, para não serem construídos com número
inventado.

---

## 4. O que isso define para a construção

1. **Fase 1 é viável integralmente pela API.** Comercial e rentabilidade não dependem
   de nada que falte, exceto a hierarquia gerente→cambista, que precisa ser validada
   em `users` antes de REN-07.
2. **Fase 2 muda de ordem.** Começa por composição de carteira (simples/múltipla,
   número de seleções, faixa de cotação), que cobre tudo, e só então entra liga e
   mercado, com a base declarada.
3. **Fase 3 encolhe** para exposição contábil em aberto e tempo de liquidação.
4. **A planilha de custos entra como fonte de primeira classe**, não como anexo: sem
   ela não há lucro real.
5. **Histórico é responsabilidade do BI.** Como a API limita a 31 dias por consulta e
   não guarda snapshots, qualquer indicador de evolução de seis semanas exige que o BI
   acumule e guarde suas próprias séries na base analítica autorizada.

---

## 5. Próximo passo proposto

Validar a hierarquia em `users` e `commissions` (item 4 da Fase 0: reconciliar uma
amostra de período completo), e então construir a Fase 1 sobre a base já existente do
projeto.

*A fonte 01Bets permanece somente leitura. Nenhuma alteração na plataforma está
autorizada.*
