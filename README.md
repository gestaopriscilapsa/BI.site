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

## 2. Publicar no GitHub Pages

```bash
git init
git add .
git commit -m "BI da Casa"
git branch -M main
git remote add origin https://github.com/SEU-USUARIO/bi-casa.git
git push -u origin main
```

No repositório: **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `(root)` → Save**.

Em um ou dois minutos a página fica em `https://SEU-USUARIO.github.io/bi-casa/`.

> O repositório pode ser público sem problema: não há nenhuma credencial nele.
> O token é digitado por você e guardado apenas no seu navegador. Quem abrir a
> página sem token não vê dado nenhum.

## 3. Entrar

Abra a página, cole o token, clique em **Testar conexão**.

- **Funcionou** → clique em Entrar. Terminou.
- **Erro de CORS** → a API não autoriza chamadas vindas do GitHub Pages. Siga o passo 4.
- **401 ou 403** → token incorreto, expirado ou revogado. Crie outra chave.

## 4. Só se der erro de CORS: publicar o intermediário

A pasta `worker/` tem um Cloudflare Worker que fica entre a página e a API.
Plano gratuito cobre folgadamente este uso.

```bash
npm i -g wrangler
wrangler login
cd worker
wrangler deploy
wrangler secret put ANALYTICS_TOKEN     # cole o token da API
wrangler secret put ALLOWED_ORIGIN      # https://SEU-USUARIO.github.io
```

Copie o endereço que o `wrangler deploy` imprime e informe em **Configuração →
Intermediário**. Com o token guardado no Worker, **deixe o campo Token em branco**:
assim ele nunca chega ao navegador. Essa é a configuração mais segura das duas.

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
worker/worker.js      intermediário opcional (Cloudflare Worker)
worker/wrangler.toml  configuração do deploy do Worker
.nojekyll             impede o GitHub Pages de processar os arquivos
```

Nenhuma dependência externa, nenhum build. Abrir `index.html` já funciona.
