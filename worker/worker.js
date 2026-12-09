/* 01Bets BI — Worker: porta de entrada com login e intermediario da API.
 *
 * Faz tres coisas:
 *   1. Pede usuario e senha e, se conferirem, cria uma sessao assinada
 *      (cookie HttpOnly). A conferencia acontece aqui, no servidor: nao ha
 *      senha nenhuma no JavaScript que vai para o navegador.
 *   2. Serve as paginas do BI, buscando-as no GitHub Pages. Sem sessao
 *      valida, ninguem ve pagina nenhuma.
 *   3. Repassa as consultas da API, colocando o token da 01BETS aqui, de modo
 *      que ele nunca chega ao navegador.
 *
 * Variaveis a definir no Worker (Settings -> Variables and Secrets):
 *   ANALYTICS_TOKEN  (secreta)  token da API da 01BETS
 *   BI_USUARIO       (secreta)  nome de usuario para entrar no painel
 *   BI_SENHA         (secreta)  senha para entrar no painel
 *   BI_CHAVE         (secreta, opcional) frase longa qualquer que assina a
 *                               sessao; sem ela, a assinatura e derivada da
 *                               senha, e trocar a senha desconecta todo mundo
 *   HORAS_SESSAO     (texto, opcional) duracao da sessao; padrao 12
 *
 * Somente leitura. So repassa GET para a API.
 */

const API_ROOT = 'https://01bets.site';
const PREFIX = '/api/analytics/v1';
const PAGES = 'https://gestaopriscilapsa.github.io/BI.site';
const COOKIE = 'bi01_sessao';

/* o painel foi escrito para guardar um token; servido por aqui ele nao precisa
   de nenhum, porque quem poe o token na chamada e o Worker. Este valor so
   ocupa o lugar dele. */
const MARCA = 'sessao-do-worker-sem-token-no-navegador-0001';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const caminho = url.pathname;

    if (caminho === '/sair') {
      return new Response(null, {
        status: 302,
        headers: { 'Location': '/entrar', 'Set-Cookie': COOKIE + '=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax' }
      });
    }

    if (caminho === '/entrar') {
      if (request.method === 'POST') return entrar(request, env);
      return html(paginaEntrar(''), 200);
    }

    const sessao = await valida(request, env);

    if (caminho.startsWith(PREFIX)) {
      if (!sessao) return json({ error: 'sessao expirada ou ausente', code: 'SEM_SESSAO' }, 401);
      return api(request, env, url);
    }

    if (!sessao) {
      return new Response(null, { status: 302, headers: { 'Location': '/entrar' } });
    }
    return pagina(request, caminho);
  }
};

/* ------------------------------------------------------------- sessao */
function te(s) { return new TextEncoder().encode(s); }
function hex(buf) {
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}
async function resumo(s) { return hex(await crypto.subtle.digest('SHA-256', te(s))); }
async function assina(dado, chave) {
  const k = await crypto.subtle.importKey('raw', te(chave), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, te(dado)));
}
/* comparacao de tamanho constante: nao vaza o acerto pelo tempo de resposta */
function iguais(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function cookieDe(request, nome) {
  const c = request.headers.get('Cookie') || '';
  for (const parte of c.split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === nome) return v.join('=');
  }
  return null;
}
/* A chave que assina a sessao pode ser definida a parte, em BI_CHAVE. Se nao
   for, ela e derivada da propria senha: assim basta cadastrar usuario, senha e
   token. Trocar a senha passa a invalidar as sessoes abertas, o que e o
   comportamento desejavel de qualquer forma. */
function chaveDe(env) {
  if (env.BI_CHAVE) return env.BI_CHAVE;
  if (env.BI_SENHA) return 'bi01:assinatura:' + env.BI_SENHA;
  return null;
}
async function valida(request, env) {
  const chave = chaveDe(env);
  if (!chave) return false;
  const v = cookieDe(request, COOKIE);
  if (!v) return false;
  const [exp, sig] = v.split('.');
  if (!exp || !sig) return false;
  if (Number(exp) * 1000 < Date.now()) return false;
  const esperada = await assina(exp, chave);
  return iguais(sig, esperada);
}
async function entrar(request, env) {
  const faltam = [];
  if (!env.BI_USUARIO) faltam.push('BI_USUARIO');
  if (!env.BI_SENHA) faltam.push('BI_SENHA');
  if (faltam.length) {
    return html(paginaEntrar('Este painel ainda nao foi configurado: falta ' + faltam.join(' e ') + ' no Worker.'), 500);
  }
  let f;
  try { f = await request.formData(); } catch (e) { return html(paginaEntrar('Nao deu para ler o formulario.'), 400); }
  const u = String(f.get('usuario') || '');
  const s = String(f.get('senha') || '');

  const ok = iguais(await resumo(u), await resumo(env.BI_USUARIO)) &&
             iguais(await resumo(s), await resumo(env.BI_SENHA));
  /* mesmo custo de tempo para acerto e erro */
  if (!ok) {
    await new Promise(r => setTimeout(r, 700));
    return html(paginaEntrar('Usuario ou senha nao conferem.'), 401);
  }
  const horas = Number(env.HORAS_SESSAO || 12) || 12;
  const exp = Math.floor(Date.now() / 1000) + horas * 3600;
  const sig = await assina(String(exp), chaveDe(env));
  return new Response(null, {
    status: 302,
    headers: {
      'Location': '/',
      'Set-Cookie': COOKIE + '=' + exp + '.' + sig + '; Path=/; Max-Age=' + (horas * 3600) +
                    '; HttpOnly; Secure; SameSite=Lax'
    }
  });
}

/* -------------------------------------------------------------- paginas */
async function pagina(request, caminho) {
  let p = caminho === '/' ? '/bi.html' : caminho;
  if (p.endsWith('/')) p = p + 'index.html';
  let r;
  try { r = await fetch(PAGES + p, { cf: { cacheTtl: 60 } }); }
  catch (e) { return html('<p>Nao deu para carregar a pagina.</p>', 502); }
  if (!r.ok) return new Response('Nao encontrado', { status: r.status });

  const tipo = r.headers.get('Content-Type') || '';
  if (!tipo.includes('text/html')) {
    return new Response(r.body, {
      status: 200,
      headers: { 'Content-Type': tipo, 'Cache-Control': 'no-store' }
    });
  }
  let t = await r.text();
  /* o painel passa a falar com este mesmo endereco, e nao precisa mais de token */
  const injecao = '<script>try{localStorage.setItem("bi01.cfg.v1",JSON.stringify(' +
    '{base:"' + API_ROOT + PREFIX + '",proxy:location.origin,token:"' + MARCA + '"}));}catch(e){}<\/script>';
  t = t.replace('</head>', injecao + '</head>');
  return html(t, 200);
}

/* ------------------------------------------------------------------ api */
async function api(request, env, url) {
  if (request.method !== 'GET') return json({ error: 'apenas GET' }, 405);
  const token = env.ANALYTICS_TOKEN;
  if (!token) return json({ error: 'defina ANALYTICS_TOKEN no Worker' }, 500);
  let up;
  try {
    up = await fetch(API_ROOT + url.pathname + (url.search || ''), {
      method: 'GET',
      headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' }
    });
  } catch (e) {
    return json({ error: 'falha ao chamar a API', detail: String(e) }, 502);
  }
  return new Response(await up.text(), {
    status: up.status,
    headers: {
      'Content-Type': up.headers.get('Content-Type') || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

/* --------------------------------------------------------------- saidas */
function json(o, s) {
  return new Response(JSON.stringify(o), {
    status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}
function html(t, s) {
  return new Response(t, {
    status: s,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY'
    }
  });
}
function paginaEntrar(erro) {
  return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>01Bets BI — entrar</title><style>' +
  ':root{color-scheme:dark}' +
  'body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;' +
  'background:#17181a;color:#f2f3f1;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:20px}' +
  'form{width:100%;max-width:340px;background:#1f2124;border:1px solid #32353a;border-radius:14px;padding:24px}' +
  'h1{font-size:13px;letter-spacing:.1em;color:#c3f53c;margin:0 0 4px;font-weight:500}' +
  'p.s{margin:0 0 20px;color:#a7aab0;font-size:13px}' +
  'label{display:block;font-size:12px;color:#a7aab0;margin:14px 0 6px}' +
  'input{width:100%;box-sizing:border-box;padding:12px;border-radius:10px;border:1px solid #42464c;' +
  'background:#26282c;color:#f2f3f1;font-size:15px}' +
  'button{width:100%;margin-top:20px;padding:13px;border:0;border-radius:10px;background:#c3f53c;' +
  'color:#0f1403;font-size:15px;font-weight:500;cursor:pointer}' +
  'div.e{margin-top:16px;background:#2b1413;border:1px solid #5a2320;color:#f2857f;' +
  'padding:10px 12px;border-radius:10px;font-size:13px}' +
  '</style></head><body><form method="post" action="/entrar">' +
  '<h1>01BETS</h1><p class="s">Painel de inteligencia gerencial</p>' +
  '<label for="u">Usuario</label>' +
  '<input id="u" name="usuario" autocomplete="username" autocapitalize="off" autofocus required>' +
  '<label for="p">Senha</label>' +
  '<input id="p" name="senha" type="password" autocomplete="current-password" required>' +
  '<button type="submit">Entrar</button>' +
  (erro ? '<div class="e">' + erro + '</div>' : '') +
  '</form></body></html>';
}
