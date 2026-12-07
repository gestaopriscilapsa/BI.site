/* Intermediario entre a pagina no GitHub Pages e a API da 01BETS.
 *
 * Resolve o bloqueio de CORS: a pagina fala com este Worker, e o Worker fala
 * com a API (servidor para servidor, onde CORS nao se aplica).
 *
 * Opcional, e mais seguro: defina a variavel secreta ANALYTICS_TOKEN com o
 * token da API. Assim ele fica guardado aqui e nunca chega ao navegador; na
 * pagina, deixe o campo Token em branco.
 *
 * Variaveis de ambiente:
 *   ANALYTICS_TOKEN  (secreta, opcional) token da API da 01BETS
 *   ALLOWED_ORIGIN   (opcional) origens autorizadas, separadas por virgula
 *
 * So repassa GET. Nenhum outro metodo e aceito.
 */

const API_ROOT = 'https://01bets.site';
const PREFIX = '/api/analytics/v1';
const DEFAULT_ORIGIN = 'https://gestaopriscilapsa.github.io';

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGIN || DEFAULT_ORIGIN)
      .split(',').map(s => s.trim()).filter(Boolean);
    const okOrigin = allowed.includes('*') ? '*' : (allowed.includes(origin) ? origin : null);

    const cors = {
      'Access-Control-Allow-Origin': okOrigin || 'null',
      'Access-Control-Allow-Methods': 'GET,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,Accept',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin'
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }
    if (!okOrigin) {
      return json({ error: 'origem nao autorizada', origin: origin }, 403, cors);
    }
    if (request.method !== 'GET') {
      return json({ error: 'apenas GET' }, 405, cors);
    }

    const url = new URL(request.url);
    if (!url.pathname.startsWith(PREFIX)) {
      return json({ error: 'caminho fora de ' + PREFIX }, 404, cors);
    }

    const token = env.ANALYTICS_TOKEN ||
      (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token) {
      return json({ error: 'sem token: defina ANALYTICS_TOKEN ou envie Authorization' }, 401, cors);
    }

    const target = API_ROOT + url.pathname + (url.search || '');
    let upstream;
    try {
      upstream = await fetch(target, {
        method: 'GET',
        headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' }
      });
    } catch (e) {
      return json({ error: 'falha ao chamar a API', detail: String(e) }, 502, cors);
    }

    const body = await upstream.text();
    const headers = Object.assign({}, cors, {
      'Content-Type': upstream.headers.get('Content-Type') || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    return new Response(body, { status: upstream.status, headers: headers });
  }
};

function json(obj, status, extra) {
  return new Response(JSON.stringify(obj), {
    status: status,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, extra || {})
  });
}
