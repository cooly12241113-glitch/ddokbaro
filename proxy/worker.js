// 똑바로 길찾기 중계 서버 (Cloudflare Worker)
// 카카오 REST API 키를 브라우저에 노출하지 않고, 허용한 사이트에서 온 요청만 카카오 길찾기 API로 넘긴다.
// 키는 코드에 넣지 않는다: `npx wrangler secret put KAKAO_REST_KEY` 로 저장.
const ROUTES = {
  '/walk': { url: 'https://dapi.kakao.com/v2/routing/walk', params: ['start_x', 'start_y', 'end_x', 'end_y', 'route_mode'] },
  '/transit': { url: 'https://dapi.kakao.com/v2/routing/publictraffic', params: ['start_x', 'start_y', 'end_x', 'end_y'] }
};
const COORD = /^-?\d{1,3}(\.\d{1,12})?$/;

export default {
  async fetch(req, env) {
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const origin = req.headers.get('Origin') || '';
    const ok = allowed.includes(origin);
    const cors = { 'Access-Control-Allow-Origin': ok ? origin : (allowed[0] || ''), 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin' };
    const json = (obj, status) => new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'GET') return json({ error: 'method' }, 405);
    if (!ok) return json({ error: 'origin not allowed' }, 403);
    if (!env.KAKAO_REST_KEY) return json({ error: 'server key missing' }, 500);

    const url = new URL(req.url), route = ROUTES[url.pathname];
    if (!route) return json({ error: 'not found' }, 404);
    const q = new URLSearchParams();
    for (const k of route.params) {
      const v = url.searchParams.get(k);
      if (v == null) continue;
      if (k.endsWith('_x') || k.endsWith('_y')) { if (!COORD.test(v)) return json({ error: 'bad ' + k }, 400); }
      else if (!/^[A-Z_]{1,20}$/.test(v)) return json({ error: 'bad ' + k }, 400);
      q.set(k, v);
    }
    const r = await fetch(`${route.url}?${q}`, { headers: { Authorization: `KakaoAK ${env.KAKAO_REST_KEY}` } });
    return new Response(r.body, { status: r.status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
};
