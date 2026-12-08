// 똑바로 길찾기 중계 서버 (Cloudflare Worker)
// 카카오 REST API 키와 공공데이터포털 키를 브라우저에 노출하지 않고, 허용한 사이트에서 온 요청만 넘긴다.
// 키는 코드에 넣지 않는다: `npx wrangler secret put KAKAO_REST_KEY`, `npx wrangler secret put DATA_GO_KR_KEY` 로 저장.
const ROUTES = {
  '/walk': { url: 'https://dapi.kakao.com/v2/routing/walk', params: ['start_x', 'start_y', 'end_x', 'end_y', 'route_mode'] },
  '/transit': { url: 'https://dapi.kakao.com/v2/routing/publictraffic', params: ['start_x', 'start_y', 'end_x', 'end_y'] }
};
const COORD = /^-?\d{1,3}(\.\d{1,12})?$/;
const ID = /^[0-9]{1,12}$/;

export default {
  async fetch(req, env) {
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const origin = req.headers.get('Origin') || '';
    const ok = allowed.includes(origin);
    const cors = { 'Access-Control-Allow-Origin': ok ? origin : (allowed[0] || ''), 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin' };
    const json = (obj, status) => new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'GET') return json({ error: 'method' }, 405);
    if (!ok) return json({ error: 'origin not allowed' }, 403);

    const url = new URL(req.url);
    if (url.pathname === '/bus') return bus(url.searchParams, env, json);

    const route = ROUTES[url.pathname];
    if (!route) return json({ error: 'not found' }, 404);
    if (!env.KAKAO_REST_KEY) return json({ error: 'server key missing' }, 500);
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

// ---------- 버스 도착정보 ----------
// /bus?x=경도&y=위도 : 그 좌표에서 가장 가까운 정류장(경기·서울 각각)을 찾아 도착정보를 준다.
// /bus?gg=정류소ID&ars=정류소번호 : 이미 찾은 정류장의 도착정보만 다시 받는다(호출 수 절약).
// 응답: { stops: [{ src, id, name, dist, arr: [{ route, t1, t2, n1, n2, dest }] }] }  (t = 초, n = 몇 정거장 전, 정보 없으면 null)
const GG = 'https://apis.data.go.kr/6410000';
const SEOUL = 'http://ws.bus.go.kr/api/rest/stationinfo';
const NEAR = 80; // 카카오가 준 정류장 좌표와 이만큼 안에 있는 정류장만 같은 곳으로 본다(길 건너편 정류장은 보통 이보다 멀다)

async function bus(sp, env, json) {
  const key = env.DATA_GO_KR_KEY;
  if (!key) return json({ error: 'no bus key' }, 503);
  const x = sp.get('x'), y = sp.get('y'), gg = sp.get('gg'), ars = sp.get('ars');
  if (x != null || y != null) { if (!COORD.test(x || '') || !COORD.test(y || '')) return json({ error: 'bad coord' }, 400); }
  else if (!(gg && ID.test(gg)) && !(ars && ID.test(ars))) return json({ error: 'need x,y or gg/ars' }, 400);

  const tasks = [];
  if (x != null) {
    tasks.push(ggNear(key, +x, +y).then(s => s && ggArr(key, s)).catch(() => null));
    tasks.push(seoulNear(key, +x, +y).then(s => s && seoulArr(key, s)).catch(() => null));
  } else {
    if (gg && ID.test(gg)) tasks.push(ggArr(key, { src: 'gg', id: gg }).catch(() => null));
    if (ars && ID.test(ars)) tasks.push(seoulArr(key, { src: 'seoul', id: ars }).catch(() => null));
  }
  const stops = (await Promise.all(tasks)).filter(Boolean);
  return json({ stops }, 200);
}

const list = v => Array.isArray(v) ? v : v ? [v] : [];
const num = v => (v === '' || v == null || isNaN(+v)) ? null : +v;
function meters(x1, y1, x2, y2) {
  const k = Math.PI / 180, dx = (x2 - x1) * k * Math.cos(y1 * k), dy = (y2 - y1) * k;
  return Math.round(6371000 * Math.hypot(dx, dy));
}
async function getJ(u) {
  const r = await fetch(u, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(7000) });
  if (!r.ok) throw new Error('http ' + r.status);
  return r.json();
}
const nearest = (arr) => arr.filter(s => s.dist <= NEAR).sort((a, b) => a.dist - b.dist)[0] || null;

// 경기도 버스정보(GBIS): 주변 정류장 → 도착정보
async function ggNear(key, x, y) {
  const q = new URLSearchParams({ serviceKey: key, x: String(x), y: String(y), format: 'json' });
  const j = await getJ(`${GG}/busstationservice/v2/getBusStationAroundListv2?${q}`);
  const b = (j.response || j).msgBody || {};
  return nearest(list(b.busStationList).map(s => ({ src: 'gg', id: String(s.stationId), name: s.stationName, no: s.mobileNo, dist: meters(x, y, +s.x, +s.y) })));
}
async function ggArr(key, st) {
  const q = new URLSearchParams({ serviceKey: key, stationId: st.id, format: 'json' });
  const j = await getJ(`${GG}/busarrivalservice/v2/getBusArrivalListv2?${q}`);
  const b = (j.response || j).msgBody || {};
  const sec = (s, m) => num(s) != null ? num(s) : num(m) != null ? num(m) * 60 : null;
  st.arr = list(b.busArrivalList).map(a => ({
    route: String(a.routeName ?? ''), dest: a.routeDestName || '',
    t1: sec(a.predictTimeSec1, a.predictTime1), t2: sec(a.predictTimeSec2, a.predictTime2),
    n1: num(a.locationNo1), n2: num(a.locationNo2), end: a.flag === 'STOP'
  })).filter(a => a.route);
  return st;
}

// 서울 버스정보: 주변 정류장 → 정류장 도착정보(정류소 고유번호 arsId 기준)
async function seoulNear(key, x, y) {
  const q = new URLSearchParams({ serviceKey: key, tmX: String(x), tmY: String(y), radius: String(NEAR + 40), resultType: 'json' });
  const j = await getJ(`${SEOUL}/getStationByPos?${q}`);
  const items = list(j.msgBody && j.msgBody.itemList);
  return nearest(items.filter(s => s.arsId && s.arsId !== '0').map(s => ({ src: 'seoul', id: String(s.arsId), name: s.stationNm, no: s.arsId, dist: meters(x, y, +s.gpsX, +s.gpsY) })));
}
// "3분20초후[2번째 전]", "곧 도착", "운행종료", "출발대기" 같은 안내문을 초·정거장 수로 바꾼다
function parseMsg(m) {
  m = m || '';
  if (/곧 도착/.test(m)) return { t: 30, n: 0 };
  const mm = m.match(/(\d+)분/), ss = m.match(/(\d+)초/), nn = m.match(/\[(\d+)번째 전\]/);
  if (!mm && !ss) return { t: null, n: nn ? +nn[1] : null };
  return { t: (mm ? +mm[1] * 60 : 0) + (ss ? +ss[1] : 0), n: nn ? +nn[1] : null };
}
async function seoulArr(key, st) {
  const q = new URLSearchParams({ serviceKey: key, arsId: st.id, resultType: 'json' });
  const j = await getJ(`${SEOUL}/getStationByUid?${q}`);
  st.arr = list(j.msgBody && j.msgBody.itemList).map(a => {
    const f = parseMsg(a.arrmsg1), s = parseMsg(a.arrmsg2);
    if (!st.name && a.stNm) st.name = a.stNm;
    return { route: String(a.rtNm || ''), dest: a.adirection || '', t1: f.t, t2: s.t, n1: f.n, n2: s.n, end: /운행종료/.test(a.arrmsg1 || '') };
  }).filter(a => a.route);
  return st;
}
