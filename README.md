# BI da Casa — painel em tempo real da 01BETS

Página estática que lê a API de analytics da sua Casa direto do navegador e mostra
Caixa, bilhetes, comissões, fechamentos e resultado por usuário, com atualização
automática. Também gera o código Power Query de qualquer endpoint para colar no
Power BI.

Roda no GitHub Pages sem servidor e sem banco de dados.

---

## 1. Criar a chave da API

Na plataforma: **Configurações → Integrações de dados → Acesso à API → Criar chave**.

Guarde as duas coisas que aparecem, porque elas só aparecem uma vez:

| O que é | Para que serve |
|---|---|
| **Token** | Esta página. É o que você cola na tela de acesso. |
| **Usuário e senha** | Power BI. É a autenticação Básica que o Power BI pede. |

Nunca coloque nenhum dos dois dentro do repositório.

## 2. Onde está publicado

| O quê | Endereço |
|---|---|
| Painel | https://gestaopriscilapsa.github.io/BI.site/ |
| Repositório | https://github.com/gestaopriscilapsa/BI.site |
| Intermediário | https://bi-casa-proxy.gestaopriscilapsa.workers.dev |
| Pasta local | `C:\Users\nilso\Documents\BI.site` |

O GitHub Pages publica a branch `main` a partir da raiz.

> O repositório pode ser público sem problema: não há nenhuma credencial nele.
> O token é digitado por você e guardado apenas no seu navegador. Quem abrir a
> página sem token não vê dado nenhum.

## 3. Entrar

Abra o painel, cole o token, clique em **Testar conexão**, depois em **Entrar**.
Não há mais nada a configurar: o intermediário já vem preenchido.

Se der **401 ou 403**, o token está incorreto, expirado ou revogado — crie outra chave.

## 4. O intermediário (já no ar)

A API da 01BETS não autoriza chamadas de navegador vindas do GitHub Pages: é um
bloqueio de CORS, e ele acontece antes de a API olhar a autenticação. Por isso a
página não fala direto com a API. Ela fala com um Cloudflare Worker, e o Worker
fala com a API — conversa de servidor para servidor, onde CORS não se aplica.

O código está em `worker/worker.js` e já está publicado. Ele só repassa `GET`,
e só aceita chamadas vindas de `https://gestaopriscilapsa.github.io`.

### Opcional: esconder o token do navegador

Hoje o token sai do seu navegador em cada chamada. Para que ele nunca mais saia
de lá, guarde-o no próprio Worker:

1. No painel da Cloudflare, abra o Worker `bi-casa-proxy`.
2. **Settings → Variables and Secrets → Add**, tipo **Secret**.
3. Nome `ANALYTICS_TOKEN`, valor: o token da API. Salve e implante.
4. No painel, em **Configuração**, apague o campo Token e salve.

A partir daí o token fica só na Cloudflare. Se a melhor opção for essa, vale
fazer — mas o painel funciona sem isso.

### Se um dia a API liberar o acesso direto

Se o 01BETS passar a autorizar a origem `https://gestaopriscilapsa.github.io`,
o intermediário deixa de ser necessário: basta apagar o campo **Intermediário**
em Configuração.

---

## O que a página faz

**Painéis**
- *Caixa em tempo real* — indicadores do período, composição em barras e série por dia.
- *Comissões por semana fechada* — totais por tipo nas semanas completas.
- *Resultado por usuário* — ranking de cambistas e gerentes.

**Consultas**
- *Console de endpoints* — os 16 endpoints da API em tabela, com filtros,
  ordenação por coluna, exportação CSV e visualização do JSON cru.
- *Caminho livre* — digite qualquer caminho, para endpoints e parâmetros que
  esta página ainda não conhece.

**Integrações**
- *Gerador Power Query* — código M pronto para colar no Editor Avançado, com
  paginação por cursor e fatiamento de período já resolvidos.
- *Perguntas para o MCP* — o endereço da conexão e perguntas que funcionam bem.

## Limites que vêm da API, não da página

- Cada consulta cobre no máximo **31 dias**. Períodos maiores são divididos
  automaticamente em várias chamadas.
- A paginação é por cursor (`nextCursor` enquanto `hasMore` for verdadeiro). A
  página segue até 25 páginas por consulta, como trava de segurança.
- A API é de leitura e por intervalo de datas: não há webhook nem push. "Tempo
  real" aqui significa reconsultar a cada 15 segundos ou mais — e o piso prático
  é o limite de chamadas da sua Casa, visível em `/context`.
- No Power BI publicado no serviço, o teto é de **8 atualizações agendadas por
  dia no Pro** e **48 no Premium por usuário ou capacidade Fabric** — ou seja,
  no melhor caso uma atualização a cada 30 minutos.
- O Power BI fala **direto** com a API, sem passar pelo intermediário: CORS é uma
  regra de navegador, e o Power BI não é um navegador.

## Sobre o token

- Fica em `localStorage`, preso ao navegador e ao endereço da página.
- Vai somente para o endereço da API configurado (ou para o seu Worker).
- Em computador compartilhado, desmarque *Lembrar neste navegador*.
- **Sair e apagar token** remove tudo.
- Se desconfiar que vazou, revogue a chave na plataforma e crie outra. O token é
  independente da sua senha de acesso ao 01BETS.

## Arquivos

```
index.html            tela de acesso e estrutura do painel
assets/app.js         cliente da API, painéis, console, gerador Power Query
assets/styles.css     estilos, com modo claro e escuro automáticos
worker/worker.js      intermediário entre a página e a API (Cloudflare Worker)
worker/wrangler.toml  configuração do deploy do Worker
.nojekyll             impede o GitHub Pages de processar os arquivos
```

Nenhuma dependência externa, nenhum build. Abrir `index.html` já funciona.
