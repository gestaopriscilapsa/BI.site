/* Intermediário opcional entre a página no GitHub Pages e a API da 01BETS.
 *
 * Serve a dois propósitos:
 *   1. Resolve bloqueio de CORS: a página passa a falar com o Worker, e o
 *      Worker fala com a API (servidor para servidor, sem CORS).
 *   2. Esconde o token: guardado como segredo no Cloudflare, ele nunca chega
 *      ao navegador. Nesse modo, deixe o campo Token em branco na página.
 *
 * Publicar:
 *   npm i -g wrangler
 *   wrangler login
 *   wrangler deploy
 *   wrangler secret put ANALYTICS_TOKEN
 *   wrangler secret put ALLOWED_ORIGIN   // ex.: https://priscila.github.io
 *
 * Só repassa GET. Nenhuma outra rota é aceita.
 */

const API_ROOT = 'https://01bets.site';
const PREFIX = '/api/analytics/v1';

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean);
    const okOrigin = allowed.length === 0 ? '*' : (allowed.includes(origin) ? origin : null);

    const cors = {
      'Access-Control-Allow-Origin': okOrigin || 'null',
      'Access-Control-Allow-Methods': 'GET,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin'
    };

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    if (!okOrigin) {
      return json({ error: 'origem não autorizada' }, 403, cors);
    }
    if (request.method !== 'GET') {
      return json({ error: 'apenas GET' }, 405, cors);
    }

    const url = new URL(request.url);
    if (!url.pathname.startsWith(PREFIX)) {
      return json({ error: 'caminho fora de ' + PREFIX }, 404, cors);
    }

    // O token do segredo tem prioridade; se não houver, repassa o do navegador.
    const token = env.ANALYTICS_TOKEN || (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'sem token: configure ANALYTICS_TOKEN ou envie Authorization' }, 401, cors);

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
    return new Response(body, { status: upstream.status, headers });
  }
};

function json(obj, status, extra) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, extra || {})
  });
}
