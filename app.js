// 똑바로 — 길치를 위한 길찾기
// 지도·장소 검색: 카카오맵 JavaScript SDK / 도보·대중교통 경로: 카카오 길찾기 API(중계 서버 경유)
{
const KEYS = window.DDOKBARO_CONFIG || {};
const PROXY = (KEYS.proxyUrl || '').replace(/\/$/, '');
const $ = s => document.querySelector(s);
const R = 6371000, rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
const n360 = a => ((a % 360) + 360) % 360;
const n180 = a => { a = n360(a); return a > 180 ? a - 360 : a; };
const dist = (a, b) => { const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]); const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const bearing = (a, b) => { const p1 = rad(a[0]), p2 = rad(b[0]), dl = rad(b[1] - a[1]); return n360(deg(Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)))); };
const move = (p, brg, m) => { const d = m / R, b = rad(brg), p1 = rad(p[0]), l1 = rad(p[1]); const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b)); return [deg(p2), deg(l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2)))]; };
const fmtM = m => m < 1000 ? Math.max(0, Math.round(m / 5) * 5) + 'm' : (m / 1000).toFixed(1) + 'km';
const fmtT = s => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? m + '분' : Math.floor(m / 60) + '시간 ' + (m % 60 ? m % 60 + '분' : ''); };
const won = v => v ? v.toLocaleString('ko-KR') + '원' : '';
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

// 판정 기준: 화살표와 몸 방향 차이가 OK 이하면 정상, WARN 초과가 DELAY 동안 이어지면 경고
const CFG = { LOOK: 25, OK: 35, WARN: 70, CLEAR: 45, OFF: 35, ARRIVE: 15, DELAY: 1200, REPEAT: 3000, GETOFF: 400, WALK_MPS: 1.2,
  // 탈것 판단: 시속 15km(4m/s) 넘게 움직이면 탄 것, 경로에서 150m 넘게 벗어나거나 거꾸로 가면 잘못 탄 것,
  // 정확한 위치가 20초 넘게 안 오면(지하) 시간으로 짐작, 오차 100m 넘는 위치는 대중교통 안내에 안 쓴다
  RIDE_MPS: 4, WRONG: 150, STALE: 20000, POOR_ACC: 100 };
const S = { pos: null, heading: null, src: null, dest: null, destName: '', route: null, along: 0, off: 0, nav: false, demo: false, wrongSince: 0, lastAlarm: 0, alarming: false, lastReroute: 0, arrived: false, sound: true, follow: true, target: null, sensors: false, mode: 'walk', walkMode: 'BROAD_FIRST', walk: null, transit: [], tIdx: 0, seg: null, alerted: new Set(), req: 0,
  boarded: new Set(), boardAt: null, forceSeg: null, hist: [], speed: 0, gpsSpeed: null, fastN: 0, maxAlong: 0, lastFixT: 0, dr: null, wrongN: 0, lastWrong: 0 };

let toastT;
const toast = (msg, ms = 2600) => { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); };
const setup = msg => { $('#setupMsg').textContent = msg; $('#setup').hidden = false; };

async function getJSON(url, tries = 2) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 12000);
  try { const r = await fetch(url, { signal: ac.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
  catch (e) {
    // 휴대폰 데이터가 잠깐 끊기면 연결이 닫히곤 한다. 시간 초과·요청 오류(4xx)가 아니면 한 번 더 시도한다
    if (tries > 1 && e.name !== 'AbortError' && !/^HTTP 4/.test(e.message)) { await new Promise(r => setTimeout(r, 600)); return getJSON(url, tries - 1); }
    throw e;
  }
  finally { clearTimeout(t); }
}

// ---------- 카카오 지도 ----------
let K, map, places, geocoder, meOv, meEl, accC, destOv, lines = [];
let coneRot = 0, arrowRot = 0;
const LL = p => new K.LatLng(p[0], p[1]);
const center = () => { const c = map.getCenter(); return [c.getLat(), c.getLng()]; };

function loadKakao() {
  return new Promise((ok, fail) => {
    if (!KEYS.kakaoJsKey) return fail(new Error('nokey'));
    const s = document.createElement('script');
    s.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(KEYS.kakaoJsKey)}&libraries=services&autoload=false`;
    s.onload = () => window.kakao && kakao.maps ? kakao.maps.load(ok) : fail(new Error('sdk'));
    s.onerror = () => fail(new Error('sdk'));
    document.head.append(s);
  });
}

function initMap() {
  K = kakao.maps;
  map = new K.Map($('#map'), { center: LL([37.5665, 126.978]), level: 3 });
  places = new K.services.Places();
  geocoder = new K.services.Geocoder();
  K.event.addListener(map, 'dragstart', () => { S.follow = false; });
  K.event.addListener(map, 'click', e => { if (S.demo) setPos([e.latLng.getLat(), e.latLng.getLng()], 5, null, 0); });
  K.event.addListener(map, 'rightclick', e => { if (!S.nav) pickAt(e.latLng); });
  // 길게 누르기로 목적지 고르기
  const box = $('#map'); let t = null, sx = 0, sy = 0;
  const cancel = () => clearTimeout(t);
  box.addEventListener('pointerdown', e => {
    if (!e.isPrimary) return cancel();
    if (S.nav) return;
    sx = e.clientX; sy = e.clientY; cancel();
    t = setTimeout(() => { const r = box.getBoundingClientRect(); buzz(30); pickAt(map.getProjection().coordsFromContainerPoint(new K.Point(sx - r.left, sy - r.top))); }, 600);
  }, true);
  box.addEventListener('pointermove', e => { if (Math.hypot(e.clientX - sx, e.clientY - sy) > 10) cancel(); }, true);
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(n => box.addEventListener(n, cancel, true));
}
function setView(p, level) { map.setCenter(LL(p)); if (level) map.setLevel(level); }
function fitPts(pts) {
  const b = new K.LatLngBounds(); pts.forEach(p => b.extend(LL(p)));
  const wide = innerWidth >= 900;
  map.setBounds(b, 90, 30, wide ? 60 : Math.round(innerHeight * .5), 30);
}

function drawMe() {
  if (!S.pos || !map) return;
  if (!meOv) {
    meEl = el('div', 'me nohead'); meEl.innerHTML = '<div class="cone"></div><div class="dot"></div>';
    accC = new K.Circle({ center: LL(S.pos), radius: 10, strokeWeight: 0, fillColor: '#0a5cff', fillOpacity: .12, map });
    meOv = new K.CustomOverlay({ position: LL(S.pos), content: meEl, xAnchor: .5, yAnchor: .5, zIndex: 10, map });
  } else meOv.setPosition(LL(S.pos));
  if (S.heading != null) {
    meEl.classList.remove('nohead');
    coneRot += n180(S.heading - coneRot);
    meEl.firstChild.style.transform = `rotate(${coneRot}deg)`;
  }
}

function setPos(p, acc, gpsHead, speed) {
  const first = !S.pos;
  S.pos = p;
  if (!map) return;
  drawMe(); accC.setPosition(LL(p)); accC.setRadius(Math.min(acc || 10, 200));
  if (S.src !== 'compass' && S.src !== 'demo' && gpsHead != null && !isNaN(gpsHead) && speed > 0.6) setHeading(gpsHead, 'gps');
  if (first && !S.nav && !S.dest) setView(p, 3);
  if (S.dest && !S.walk && !S.loading) loadRoutes();
  const good = acc == null || acc <= CFG.POOR_ACC;
  // GPS가 속도를 알려 주면(0 포함) 그걸 믿고, 모르면(null·-1) 위치 변화로 계산한다
  if (good) { S.lastFixT = Date.now(); S.gpsSpeed = speed != null && speed >= 0 ? speed : null; }
  if (!S.nav) return;
  if (S.follow) map.panTo(LL(p));
  // 대중교통 안내 중엔 오차 큰 위치(지하 와이파이 위치 등)는 버린다. 도보 안내는 그대로 따라간다
  if (!good && S.route && S.route.meta.kind === 'transit') return;
  // 지하에서 짐작하던 중 진짜 위치가 다시 잡히면 짐작을 끝낸다(짐작이 앞서 있을 수 있어 시작점부터 다시 맞춘다)
  if (S.dr) { S.along = S.dr.al0; S.dr = null; }
  onNavPos();
}

// ---------- 위치(GPS) ----------
function startGeo() {
  if (!('geolocation' in navigator)) { toast('이 기기는 위치 기능을 지원하지 않아요. 데모로 체험해 보세요.'); return; }
  navigator.geolocation.watchPosition(p => {
    if (S.demo) return;
    setPos([p.coords.latitude, p.coords.longitude], p.coords.accuracy, p.coords.heading, p.coords.speed);
  }, e => {
    if (S.pos || S.demo) return;
    toast(e.code === 1 ? '위치 권한이 꺼져 있어요. 브라우저 설정에서 허용하거나 데모로 체험해 보세요.' : '위치를 아직 못 찾았어요. 하늘이 보이는 곳에서 다시 시도해 보세요.', 5000);
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
}

// ---------- 몸 방향(나침반) ----------
let smooth = null;
function setHeading(h, src) {
  if (S.demo && src !== 'demo') return;
  if (src === 'gps' && S.src === 'compass') return;
  S.src = src;
  smooth = (smooth == null || src === 'demo') ? h : n360(smooth + n180(h - smooth) * 0.25);
  S.heading = smooth;
  drawMe();
  if (S.nav) render();
}
const screenAngle = () => (screen.orientation && screen.orientation.angle) || window.orientation || 0;
function tiltHeading(a, b, g) {
  // 폰을 눕혀 들면 윗변 방향, 세워 들면 카메라(뒷면) 방향을 몸의 앞으로 본다
  if (b == null || Math.abs(b) < 40) return 360 - a + screenAngle();
  const x = rad(b), y = rad(g || 0), z = rad(a);
  const cX = Math.cos(x), cY = Math.cos(y), cZ = Math.cos(z), sX = Math.sin(x), sY = Math.sin(y), sZ = Math.sin(z);
  const Vx = -cZ * sY - sZ * sX * cY, Vy = -sZ * sY + cZ * sX * cY;
  let h = Math.atan(Vx / Vy);
  if (Vy < 0) h += Math.PI; else if (Vx < 0) h += 2 * Math.PI;
  return deg(h);
}
function onOrient(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === 'number' && !isNaN(e.webkitCompassHeading)) h = e.webkitCompassHeading + screenAngle();
  else if ((e.absolute || e.type === 'deviceorientationabsolute') && e.alpha != null) h = tiltHeading(e.alpha, e.beta, e.gamma);
  if (h == null || isNaN(h)) return;
  setHeading(n360(h), 'compass');
}
async function enableSensors() {
  if (S.sensors || S.demo) return; S.sensors = true;
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const r = await DeviceOrientationEvent.requestPermission();
      if (r !== 'granted') toast('나침반 권한이 거부됐어요. 걷기 시작하면 GPS 방향으로 대신 안내해요.', 4000);
    }
  } catch (e) { /* 권한 창을 띄울 수 없는 환경 */ }
  if ('ondeviceorientationabsolute' in window) addEventListener('deviceorientationabsolute', onOrient);
  else addEventListener('deviceorientation', onOrient);
}

// ---------- 소리·진동·화면 켜짐 ----------
let actx = null, wake = null;
function unlockAudio() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch (e) {} }
function beep(freq = 880, times = 2) {
  if (!actx || !S.sound) return;
  const t0 = actx.currentTime;
  for (let i = 0; i < times; i++) {
    const o = actx.createOscillator(), g = actx.createGain(), t = t0 + i * 0.22;
    o.type = 'square'; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 0.18);
  }
}
const buzz = p => { try { navigator.vibrate && navigator.vibrate(p); } catch (e) {} };
async function keepAwake() { try { if ('wakeLock' in navigator && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (S.nav && document.visibilityState === 'visible') keepAwake(); });

// ---------- 장소 검색(카카오 로컬) ----------
let typeT = null, lastQ = '';
function search(q, quiet) {
  if (!places) return;
  lastQ = q;
  const list = $('#results');
  if (!quiet) list.innerHTML = '<li class="note">찾는 중…</li>';
  const c = S.pos || center();
  places.keywordSearch(q, (data, status) => {
    if (q !== lastQ) return;
    list.innerHTML = '';
    if (status === K.services.Status.ERROR) { list.innerHTML = '<li class="note">검색 서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.</li>'; return; }
    if (status !== K.services.Status.OK || !data.length) { list.innerHTML = '<li class="note">결과가 없어요. 다른 이름으로 찾거나 지도를 길게 눌러 고르세요.</li>'; return; }
    for (const x of data) {
      const p = [+x.y, +x.x], d = x.distance ? +x.distance : dist(c, p);
      const li = el('li'), b = el('button'), t = el('span', 't'), nm = el('b', null, x.place_name);
      const cat = (x.category_name || '').split('>').pop().trim();
      if (cat) nm.append(el('i', null, cat));
      b.type = 'button';
      t.append(nm, el('small', null, x.road_address_name || x.address_name)); b.append(t, el('em', null, fmtM(d))); li.append(b); list.append(li);
      b.onclick = () => { list.innerHTML = ''; $('#q').blur(); selectDest(p, x.place_name, x.road_address_name || x.address_name); };
    }
  }, { location: LL(c), size: 10 });
}
$('#sf').addEventListener('submit', e => { e.preventDefault(); const q = $('#q').value.trim(); if (q) { clearTimeout(typeT); search(q); } });
$('#q').addEventListener('input', () => {
  const q = $('#q').value.trim(); clearTimeout(typeT);
  if (!q) { lastQ = ''; $('#results').innerHTML = ''; return; }
  if (q.length >= 2) typeT = setTimeout(() => search(q, true), 350);
});
function pickAt(ll) {
  const p = [ll.getLat(), ll.getLng()];
  selectDest(p, '지도에서 고른 곳', '');
  geocoder.coord2Address(p[1], p[0], (r, st) => {
    if (st !== K.services.Status.OK || !r[0] || S.dest !== p) return;
    const a = (r[0].road_address && r[0].road_address.address_name) || (r[0].address && r[0].address.address_name) || '';
    const bld = r[0].road_address && r[0].road_address.building_name;
    $('#dName').textContent = bld || a || '지도에서 고른 곳'; $('#dAddr').textContent = a;
    S.destName = $('#dName').textContent;
  });
}

// ---------- 경로 만들기 ----------
// 구간(seg) 목록을 한 줄 경로로 잇고, 각 구간이 경로의 몇 m~몇 m인지 기록한다
function build(from, to, segs, turns, meta) {
  const pts = [], cum = [];
  const add = p => { if (pts.length) { const last = pts[pts.length - 1]; const d = dist(last, p); if (d < 0.3) return; cum.push(cum[cum.length - 1] + d); } else cum.push(0); pts.push(p); };
  if (segs.length && dist(from, segs[0].pts[0]) > 3) segs[0].pts.unshift(from);
  const lastSeg = segs[segs.length - 1];
  if (lastSeg && dist(lastSeg.pts[lastSeg.pts.length - 1], to) > 3) lastSeg.pts.push(to);
  for (const s of segs) { s.i0 = Math.max(0, pts.length - 1); s.pts.forEach(add); s.i1 = pts.length - 1; }
  if (pts.length < 2) { pts.length = 0; cum.length = 0; add(from); add(to); segs = [{ type: 'WALK', pts: [from, to], i0: 0, i1: 1 }]; }
  for (const s of segs) { s.a0 = cum[s.i0]; s.a1 = cum[s.i1]; }
  let k = 0;
  for (const t of turns) { let best = k, bd = Infinity; for (let i = k; i < pts.length; i++) { const d = dist(pts[i], t.p); if (d < bd) { bd = d; best = i; } } t.along = cum[best]; k = best; }
  return { pts, cum, len: cum[cum.length - 1], segs, turns, meta };
}
const xy = pts => (pts || []).map(([x, y]) => [+y, +x]);
// 좌표는 소수 7자리(약 1cm)로 맞춰 보낸다. 중계 서버는 지나치게 긴 숫자를 거절한다
const odq = (from, to) => `start_x=${from[1].toFixed(7)}&start_y=${from[0].toFixed(7)}&end_x=${to[1].toFixed(7)}&end_y=${to[0].toFixed(7)}`;

async function fetchWalk(from, to) {
  if (PROXY) {
    try {
      const j = await getJSON(`${PROXY}/walk?${odq(from, to)}&route_mode=${S.walkMode}`);
      if (j.status === 'OK' && j.route) {
        const segs = [{ type: 'WALK', pts: [] }], turns = [];
        for (const leg of j.route.legs || []) for (const st of leg.steps || []) {
          segs[0].pts.push(...xy(st.path && st.path.points));
          const pr = st.properties || {};
          // "72m 이동"처럼 그냥 직진하는 안내는 빼고, 꺾기·횡단보도 같은 안내만 남긴다
          if (pr.guidance && !/^\d+m 이동$/.test(pr.guidance) && !/^(출발|도착)/.test(pr.guidance)) turns.push({ p: [+pr.y, +pr.x], text: pr.guidance });
        }
        const pr = j.route.properties || {};
        return build(from, to, segs, turns, { kind: 'walk', time: pr.totalTime, dist: pr.totalDistance, link: pr.landingUrl });
      }
      if (j.status === 'SAME_POINT') return build(from, to, [], [], { kind: 'walk', time: 0, dist: 0 });
    } catch (e) { /* 아래 OSM 경로로 대신한다 */ }
  }
  return fetchOSRM(from, to);
}
async function fetchOSRM(from, to) {
  let segs = [{ type: 'WALK', pts: [from, to] }], turns = [];
  try {
    const j = await getJSON(`https://routing.openstreetmap.de/routed-foot/route/v1/foot/${from[1]},${from[0]};${to[1]},${to[0]}?overview=full&geometries=geojson&steps=true`);
    if (j.code === 'Ok' && j.routes.length) {
      const r = j.routes[0];
      segs = [{ type: 'WALK', pts: r.geometry.coordinates.map(c => [c[1], c[0]]) }];
      const MOD = { left: '좌회전', right: '우회전', 'slight left': '왼쪽 방향', 'slight right': '오른쪽 방향', 'sharp left': '왼쪽으로 크게 돌기', 'sharp right': '오른쪽으로 크게 돌기', uturn: '뒤로 돌기' };
      turns = r.legs[0].steps.filter(s => s.maneuver.type !== 'depart' && s.maneuver.type !== 'arrive' && MOD[s.maneuver.modifier]).map(s => ({ p: [s.maneuver.location[1], s.maneuver.location[0]], text: MOD[s.maneuver.modifier] }));
    }
  } catch (e) { toast('경로를 찾지 못해 직선 방향으로 안내해요.', 3500); }
  const rt = build(from, to, segs, turns, { kind: 'walk', src: 'osm' });
  rt.meta.dist = rt.len; rt.meta.time = rt.len / CFG.WALK_MPS;
  return rt;
}
async function fetchTransit(from, to) {
  if (!PROXY) return { err: '중계 서버가 설정되지 않았어요' };
  try {
    const j = await getJSON(`${PROXY}/transit?${odq(from, to)}`);
    if (j.status !== 'OK' || !j.routes || !j.routes.length) return { err: j.status === 'EQUAL_POINTS' ? '출발지와 도착지가 같아요' : '대중교통 경로가 없어요. 가까우면 걸어가는 게 나아요' };
    const link = j.properties && j.properties.landingURL;
    return { routes: j.routes.slice(0, 5).map(r => {
      const raw = (r.steps || []).map(st => {
        const pr = st.properties || {}, type = pr.type || st.type;
        const veh = pr.vehicles || st.vehicles || [], stops = (pr.stops || st.stops || []).map(s => s.name);
        return { type: type === 'WALKING' ? 'WALK' : type, pts: xy(st.path && st.path.points), guidance: pr.guidance || '', lines: [...new Set(veh.map(v => v.name).filter(Boolean))], vtype: (veh[0] && veh[0].type) || '', stops, time: pr.time, distance: pr.distance };
      }).filter(s => s.pts.length);
      // 카카오 결과에는 출발지→첫 정류장, 마지막 정류장→도착지 도보가 빠져 있다. 빈 곳을 도보 구간으로 채우고,
      // 실제 걷는 길은 그 구간에 들어설 때 카카오 도보 경로로 다시 받는다(access)
      const segs = [], walkTo = (a, b) => ({ type: 'WALK', pts: [a, b], access: true, stops: [], lines: [] });
      let prev = from;
      for (const s of raw) { if (dist(prev, s.pts[0]) > 15) segs.push(walkTo(prev, s.pts[0])); segs.push(s); prev = s.pts[s.pts.length - 1]; }
      if (dist(prev, to) > 15) segs.push(walkTo(prev, to));
      const p = r.properties || {};
      return build(from, to, segs, [], { kind: 'transit', time: p.totalTime, dist: p.totalDistance, transfers: p.transfers, fare: p.fare && p.fare.value, link });
    }) };
  } catch (e) { return { err: '대중교통 경로를 불러오지 못했어요' }; }
}

// ---------- 버스 도착정보 ----------
// 중계 서버가 공공데이터포털(경기·서울 버스정보)에서 정류장 도착 예정 시간을 받아 준다. 키가 아직 없으면 조용히 끈다.
// 경로를 다시 받으면 구간 객체가 바뀌므로 정류장 좌표로 기억한다. 처음엔 좌표로 정류장을 찾고, 다음부턴 정류장 번호로만 묻는다
const BUS = new Map(); let busOff = false;
const normRoute = r => String(r).replace(/\(.*?\)/g, '').replace(/\s|번$/g, '').toUpperCase();
const stopKey = s => s.pts[0][0].toFixed(5) + ',' + s.pts[0][1].toFixed(5);
function wantBus(seg, maxAge = 25000) {
  if (!PROXY || busOff || !seg || seg.type !== 'BUS' || !seg.pts.length) return;
  const k = stopKey(seg), c = BUS.get(k), now = Date.now();
  if (c && (c.loading || now - c.at < (c.stops.length ? maxAge : 300000))) return;
  const q = c && c.ids ? c.ids : `x=${seg.pts[0][1].toFixed(7)}&y=${seg.pts[0][0].toFixed(7)}`;
  BUS.set(k, { ...(c || { stops: [], ids: null, at: 0 }), loading: true });
  getJSON(`${PROXY}/bus?${q}`, 1).then(j => {
    const stops = j.stops || [];
    const ids = stops.length ? stops.map(s => (s.src === 'gg' ? 'gg=' : 'ars=') + encodeURIComponent(s.id)).join('&') : (c && c.ids);
    BUS.set(k, { stops, ids, at: Date.now() });
    busChanged();
  }).catch(e => {
    // 503: 키가 아직 없음, 404: 중계 서버가 아직 옛 버전. 둘 다 이번엔 더 묻지 않는다
    if (/HTTP (503|404)/.test(e.message)) busOff = true;
    BUS.set(k, { ...(c || { stops: [], ids: null }), at: Date.now() });
  });
}
// 이 구간에서 탈 수 있는 버스들의 도착 예정(지금 기준 초)을 빠른 순으로. 정보가 없으면 null
function busArrivals(seg) {
  if (!seg || seg.type !== 'BUS' || !seg.pts.length) return null;
  const c = BUS.get(stopKey(seg)); if (!c || !c.at || !c.stops.length) return null;
  const want = new Set(seg.lines.map(normRoute)), ago = (Date.now() - c.at) / 1000, out = [];
  let matched = false;
  for (const st of c.stops) for (const a of st.arr || []) {
    if (!want.has(normRoute(a.route))) continue;
    matched = true;
    if (a.t1 != null) out.push({ route: a.route, t: a.t1 - ago, n: a.n1 });
    if (a.t2 != null) out.push({ route: a.route, t: a.t2 - ago, n: a.n2 });
  }
  if (!matched) return null;
  return out.filter(a => a.t > -60).sort((a, b) => a.t - b.t);
}
const fmtArr = t => t <= 60 ? '곧 도착' : `${Math.round(t / 60)}분 후`;
// 정류장까지 걷는 시간과 버스 도착 시간을 비교해 언제 나서면 되는지 알려 준다
function busAdvice(arr, walkSec) {
  if (!arr) return null;
  if (!arr.length) return { text: '도착 정보 없음 (차고지 대기·운행 종료일 수 있어요)', kind: 'none' };
  const ok = arr.find(a => a.t >= walkSec - 20), first = arr[0];
  if (!ok) return { text: `${first.route}번 ${fmtArr(first.t)} · 걸어가면 놓쳐요, 다음 차 정보 없음`, kind: 'late' };
  const slack = ok.t - walkSec, missed = ok !== first ? `앞 차(${fmtArr(first.t)})는 놓쳐요 · ` : '';
  const when = slack < 90 ? '지금 나가면 딱 맞아요' : `${Math.round(slack / 60)}분 뒤에 나가도 돼요`;
  return { text: `${missed}${ok.route}번 ${fmtArr(ok.t)} · ${when}`, kind: slack < 90 ? 'now' : 'wait' };
}
// 경로의 첫 탈것이 버스면 그 구간과 거기까지 걷는 시간
function firstBus(rt) {
  const i = rt.segs.findIndex(s => s.type !== 'WALK');
  if (i < 0 || rt.segs[i].type !== 'BUS') return null;
  return { seg: rt.segs[i], walk: rt.segs.slice(0, i).reduce((a, s) => a + segTime(s, 1), 0) };
}
function busChanged() {
  if (S.nav) { if (!S.arrived) render(); }
  else if (S.mode === 'transit' && !$('#sheet').hidden) renderSheet();
}
// 화면에 띄운 버스 정보는 30초마다 새로 받는다(경로 목록은 고른 경로만, 안내 중엔 기다리거나 정류장으로 가는 동안만)
setInterval(() => {
  if (busOff) return;
  if (S.nav && !S.arrived && S.seg) {
    const ride = S.seg.type === 'BUS' ? S.seg : (S.seg.type === 'WALK' && S.nextSeg && S.nextSeg.type === 'BUS') ? S.nextSeg : null;
    if (ride && !S.boarded.has(S.route.segs.indexOf(ride))) { wantBus(ride, 28000); render(); }
  } else if (!S.nav && S.mode === 'transit' && !$('#sheet').hidden && S.transit[S.tIdx]) {
    const fb = firstBus(S.transit[S.tIdx]); if (fb) { wantBus(fb.seg, 28000); renderSheet(); }
  }
}, 15000);

// ---------- 목적지 선택과 경로 비교 ----------
function selectDest(p, name, addr) {
  S.dest = p; S.destName = name; S.walk = null; S.transit = []; S.transitErr = ''; S.route = null; S.tIdx = 0;
  if (!destOv) { const d = el('div', 'pin'); d.innerHTML = '<svg width="34" height="44" viewBox="0 0 34 44"><path d="M17 43C17 43 32 26 32 16A15 15 0 0 0 2 16c0 10 15 27 15 27z" fill="#e6261f" stroke="#fff" stroke-width="2.5"/><circle cx="17" cy="16" r="5.5" fill="#fff"/></svg>'; destOv = new K.CustomOverlay({ position: LL(p), content: d, xAnchor: .5, yAnchor: 1, zIndex: 9, map }); }
  else { destOv.setPosition(LL(p)); destOv.setMap(map); }
  $('#dName').textContent = name; $('#dAddr').textContent = addr || '';
  $('#tWalk').textContent = '…'; $('#tTransit').textContent = '…';
  $('#sheet').hidden = false; document.body.classList.add('sheet');
  clearLines(); renderSheet();
  if (S.pos) loadRoutes(); else setView(p, 3);
}
async function loadRoutes() {
  if (!S.pos || !S.dest) return;
  const id = ++S.req, from = S.pos, to = S.dest;
  S.loading = true; renderSheet();
  const [w, t] = await Promise.all([fetchWalk(from, to), fetchTransit(from, to)]);
  S.loading = false;
  if (id !== S.req) return;
  S.walk = w; S.transit = t.routes || []; S.transitErr = t.err || '';
  // 걸어서 20분이 넘고 대중교통이 있으면 대중교통을 먼저 보여 준다
  S.mode = (w.meta.time > 1200 && S.transit.length && S.transit[0].meta.time < w.meta.time) ? 'transit' : 'walk';
  pickRoute(); renderSheet();
  fitPts([...S.route.pts, from, to]);
}
async function reloadWalk() {
  const id = ++S.req; S.loading = true; renderSheet();
  const w = await fetchWalk(S.pos, S.dest); S.loading = false;
  if (id !== S.req) return;
  S.walk = w; pickRoute(); renderSheet();
}
function pickRoute() {
  S.route = S.mode === 'walk' ? S.walk : (S.transit[S.tIdx] || null);
  clearLines(); if (S.route) drawRoute(S.route);
}
function clearLines() { lines.forEach(l => l.setMap(null)); lines = []; }
function drawRoute(rt) {
  const line = (path, o) => lines.push(new K.Polyline({ map, path, strokeOpacity: 1, ...o }));
  for (const s of rt.segs) {
    const path = rt.pts.slice(s.i0, s.i1 + 1).map(LL);
    const col = lineColor(s);
    line(path, { strokeWeight: 10, strokeColor: '#ffffff' });
    line(path, { strokeWeight: 6, strokeColor: col, strokeStyle: (s.type === 'WALK' && rt.meta.kind === 'transit') ? 'shortdash' : 'solid' });
  }
}
function legChips(rt) {
  const box = el('div', 'legs');
  rt.segs.forEach((s, i) => {
    if (i) box.append(el('span', 'sep', '›'));
    if (s.type === 'WALK') box.append(el('span', 'leg w', '도보 ' + fmtT(s.time || (s.a1 - s.a0) / CFG.WALK_MPS)));
    else { const c = el('span', 'leg', (s.type === 'BUS' ? '버스 ' : '') + (s.lines.slice(0, 2).join('·') || (s.type === 'BUS' ? '' : '지하철')) + (express(s) ? ' 급행' : '')); paint(c, s); box.append(c); }
  });
  return box;
}
function renderSheet() {
  document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.m === S.mode)));
  $('#tWalk').textContent = S.walk ? `${fmtT(S.walk.meta.time)} · ${fmtM(S.walk.meta.dist)}` : (S.loading ? '찾는 중…' : '–');
  $('#tTransit').textContent = S.transit.length ? `최소 ${fmtT(Math.min(...S.transit.map(r => r.meta.time)))}` : (S.loading ? '찾는 중…' : '없음');
  const o = $('#opts'); o.innerHTML = '';
  if (!S.pos) o.append(el('p', 'note', '현재 위치를 찾는 중이에요…'));
  else if (S.loading) o.append(el('p', 'note', '카카오 길찾기로 경로를 찾는 중…'));
  else if (S.mode === 'walk') {
    const chips = el('div', 'chips');
    [['BROAD_FIRST', '큰길 우선'], ['SHORTEST', '최단 거리'], ['ACCESSIBLE', '편안한 길']].forEach(([v, label]) => {
      const b = el('button', null, label); b.type = 'button'; b.setAttribute('aria-pressed', String(S.walkMode === v));
      b.onclick = () => { if (S.walkMode !== v) { S.walkMode = v; reloadWalk(); } };
      chips.append(b);
    });
    if (PROXY) o.append(chips);
    if (S.walk && S.walk.meta.src === 'osm') o.append(el('p', 'note', '카카오 도보 경로를 받지 못해 OpenStreetMap 경로를 보여 주고 있어요.'));
  } else if (!S.transit.length) o.append(el('p', 'note', S.transitErr || '대중교통 경로가 없어요.'));
  else S.transit.forEach((rt, i) => {
    const b = el('button', 'opt'), h = el('div', 'h'); b.type = 'button'; b.setAttribute('aria-pressed', String(i === S.tIdx));
    const walkM = rt.segs.filter(s => s.type === 'WALK').reduce((a, s) => a + (s.a1 - s.a0), 0);
    h.append(el('b', null, fmtT(rt.meta.time)), el('span', null, [rt.meta.transfers ? `환승 ${rt.meta.transfers}회` : '환승 없음', won(rt.meta.fare), `걷기 ${fmtM(walkM)}`].filter(Boolean).join(' · ')));
    b.append(h, legChips(rt));
    // 첫 탈것이 버스면 실제 도착 예정과 '언제 나서면 되는지'를 붙인다
    const fb = firstBus(rt);
    if (fb) {
      wantBus(fb.seg, 600000);
      const adv = busAdvice(busArrivals(fb.seg), fb.walk);
      if (adv) { const p = el('p', 'bus ' + adv.kind, adv.text); b.append(p); }
    }
    b.onclick = () => { S.tIdx = i; pickRoute(); renderSheet(); fitPts(rt.pts); };
    o.append(b);
  });
  $('#go').disabled = !S.route || S.loading;
  const link = S.route && S.route.meta.link;
  $('#kLink').hidden = !link; if (link) $('#kLink').href = link;
}
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
  if (S.mode === b.dataset.m) return;
  S.mode = b.dataset.m; pickRoute(); renderSheet(); if (S.route) fitPts(S.route.pts);
});

// ---------- 경로 위 내 위치 계산 ----------
function project(p) {
  const rt = S.route, kx = Math.cos(rad(p[0])) * R * Math.PI / 180, ky = R * Math.PI / 180;
  const X = q => [(q[1] - p[1]) * kx, (q[0] - p[0]) * ky];
  let best = null;
  for (let i = 0; i < rt.pts.length - 1; i++) {
    const a = X(rt.pts[i]), b = X(rt.pts[i + 1]), dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / l2)) : 0;
    const d = Math.hypot(a[0] + t * dx, a[1] + t * dy), along = rt.cum[i] + t * (rt.cum[i + 1] - rt.cum[i]);
    const score = d + (along < S.along - 30 ? 60 : 0); // 이미 지나온 구간으로 되돌아가 붙는 것을 막는다
    if (!best || score < best.score) best = { d, along, score };
  }
  return best;
}
function pointAt(al) {
  const { pts, cum, len } = S.route;
  al = Math.max(0, Math.min(len, al));
  for (let i = 1; i < pts.length; i++) if (cum[i] >= al) { const seg = cum[i] - cum[i - 1], t = seg ? (al - cum[i - 1]) / seg : 0; return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]; }
  return pts[pts.length - 1];
}
// 같은 노선이라도 급행·일반은 걸리는 시간이 달라서 꼭 구분해 보여 준다(카카오맵과 같게)
const express = s => s.type === 'SUBWAY' && s.vtype === '급행';
// 실제 노선도 색. 지하철은 노선 이름으로, 버스는 종류(간선·지선·광역…)로 고른다
const SUBWAY_COLORS = [['수인분당', '#F5A200'], ['신분당', '#D4003B'], ['경의중앙', '#77C4A3'], ['공항철도', '#0090D2'], ['경춘', '#0C8E72'],
  ['경강', '#003DA5'], ['서해', '#8FC31F'], ['우이신설', '#B7C452'], ['신림', '#6789CA'], ['김포골드', '#A17800'], ['에버라인', '#56AD2D'],
  ['의정부', '#FDA600'], ['GTX-A', '#9A6292'], ['인천1', '#7CA8D5'], ['인천 1', '#7CA8D5'], ['인천2', '#ED8B00'], ['인천 2', '#ED8B00'],
  ['1호선', '#0052A4'], ['2호선', '#00A84D'], ['3호선', '#EF7C1C'], ['4호선', '#00A5DE'], ['5호선', '#996CAC'], ['6호선', '#CD7C2F'],
  ['7호선', '#747F00'], ['8호선', '#E6186C'], ['9호선', '#BDB092']];
const BUS_COLORS = { 간선: '#3D5BAB', 지선: '#5BB025', 마을: '#5BB025', 일반: '#33A23D', 순환: '#F2B70A', 직행: '#E60012', 광역: '#E60012', 공항: '#00A0E9', 심야: '#2B2B2B' };
function lineColor(s) {
  if (s.type === 'SUBWAY') { const n = s.lines[0] || ''; const hit = SUBWAY_COLORS.find(([k]) => n.includes(k)); return hit ? hit[1] : '#7b3fe4'; }
  if (s.type === 'BUS') return BUS_COLORS[s.vtype] || '#13a050';
  return '#0a5cff';
}
// 밝은 노선색(9호선·경의중앙선 등) 위에는 흰 글자가 안 읽혀서 검은 글자를 쓴다
function inkOn(hex) {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return .2126 * c[0] + .7152 * c[1] + .0722 * c[2] > .4 ? '#111418' : '#fff';
}
const paint = (el, s) => { const c = lineColor(s); el.style.background = c; el.style.color = inkOn(c); };
// 받침 있는 말 뒤엔 '으로', 없거나 ㄹ 받침이면 '로'
const ro = w => { const c = w.charCodeAt(w.length - 1) - 0xAC00; return c >= 0 && c < 11172 && c % 28 && c % 28 !== 8 ? '으로' : '로'; };
// 정류장 이름 뒤에 지하철은 '역', 버스는 ' 정류장'을 붙인다(이미 붙어 있으면 그대로)
const stopName = (s, name) => name ? name + (/(정류장|역|\))$/.test(name) ? '' : s.type === 'SUBWAY' ? '역' : ' 정류장') : (s.type === 'SUBWAY' ? '역' : '정류장');
const lineName = s => s.type === 'BUS' ? `${s.lines.slice(0, 2).join('·')}번 버스`.replace(/^번 /, '') : (s.lines[0] || '지하철') + (express(s) ? ' 급행' : '');
// 배지: 노선 번호는 한 줄에 하나씩 크게, '번 버스'는 아래에 작게 (긴 번호가 상자 밖으로 넘치지 않게)
function setBadge(s) {
  const b = $('#badge'), nums = s.type === 'BUS' && s.lines.length ? s.lines.slice(0, 2) : [s.lines[0] || '지하철'];
  b.className = nums.some(n => n.length > 5) ? 'long' : ''; paint(b, s);
  b.replaceChildren(...nums.map(n => Object.assign(document.createElement('b'), { textContent: n })));
  const tag = s.type === 'BUS' ? '번 버스' : express(s) ? '급행' : '';
  if (tag) b.append(Object.assign(document.createElement('small'), { textContent: tag }));
}
const segTime =(s, part) => (s.time != null ? s.time : (s.a1 - s.a0) / CFG.WALK_MPS) * part;

function onNavPos() {
  if (!S.route || S.arrived) return;
  const pr = project(S.pos);
  if (dist(S.pos, S.dest) < CFG.ARRIVE) return arrive();
  trackMotion(pr);
  if (checkWrongRide(pr)) return;
  applyAlong(pr.along, pr.d);
}
// 속도: GPS가 준 값이 있으면 그것, 없으면 최근 12초(최소 5초) 동안 움직인 거리로 구한다.
// 위치가 한 번 튀는 것(GPS 보정)에 속지 않게 빠른 판정이 두 번 이어져야 '탄 것'으로 본다
function trackMotion(pr) {
  const now = Date.now();
  const prev = S.hist[S.hist.length - 1], gap = prev ? (now - prev.t) / 1000 : 0;
  S.hist.push({ t: now, p: S.pos });
  while (S.hist.length > 1 && now - S.hist[0].t > 12000) S.hist.shift();
  const o = S.hist[0], dt = (now - o.t) / 1000;
  S.speed = S.gpsSpeed != null ? S.gpsSpeed : dt >= 5 ? dist(o.p, S.pos) / dt : 0;
  S.fastN = S.speed >= CFG.RIDE_MPS ? S.fastN + 1 : 0;
  // 갔다가 되돌아오는 노선에서 위치가 앞쪽 구간으로 순간 튀는 경우가 있어, 말이 되는 만큼(최대 시속 144km) 나아간 것만 기록한다
  if (!prev || pr.along - S.along <= 50 + 40 * gap) S.maxAlong = Math.max(S.maxAlong, pr.along);
}
// 탈것 위에서 경로를 150m 넘게 벗어나거나 거꾸로 가면 다른 차를 탔거나 반대 방향이다. 두 번 이어지면 경고하고 새 길을 찾는다
function checkWrongRide(pr) {
  const rt = S.route, seg = S.seg;
  if (rt.meta.kind !== 'transit' || !seg) return false;
  const riding = (seg.type !== 'WALK' && S.boarded.has(rt.segs.indexOf(seg))) || S.fastN >= 2;
  const bad = riding && (pr.d > CFG.WRONG || S.maxAlong - pr.along > CFG.WRONG);
  S.wrongN = bad ? S.wrongN + 1 : 0;
  if (S.wrongN < 2 || Date.now() - S.lastWrong < 60000) return false;
  S.lastWrong = Date.now(); S.wrongN = 0;
  const back = pr.d <= CFG.WRONG;
  showAlarm('bad', back ? '반대 방향으로 가고 있어요!' : '경로와 다른 길로 가고 있어요!', `다른 ${seg.type === 'SUBWAY' ? '열차' : '차'}를 탔을 수 있어요. 다음 ${seg.type === 'SUBWAY' ? '역' : '정류장'}에서 내리세요. 지금 위치에서 새 길을 찾을게요`);
  buzz([400, 150, 400, 150, 400]); beep(440, 4);
  setTimeout(() => { if (!S.alarming) $('#alarm').hidden = true; }, 8000);
  rerouteTransit();
  return true;
}
async function rerouteTransit() {
  const r = await fetchTransit(S.pos, S.dest);
  if (!S.nav) return;
  if (!r.routes || !r.routes.length) { toast('새 길을 못 찾았어요. 내린 뒤 다시 검색해 주세요', 4500); return; }
  S.transit = r.routes; S.tIdx = 0; setNavRoute(r.routes[0]);
  toast('지금 위치에서 새 길로 안내할게요', 3000);
}
function resetTrack() { S.fastN = 0; S.boardAt = null; S.forceSeg = null; S.along = 0; S.maxAlong = 0; S.hist = []; S.boarded = new Set(); S.alerted = new Set(); S.dr = null; S.wrongN = 0; S.off = 0; }
function setNavRoute(rt) { S.route = rt; resetTrack(); clearLines(); drawRoute(rt); onNavPos(); }
function applyAlong(along, d) {
  const rt = S.route, pr = { along, d };
  S.along = along; S.offD = d;
  S.remain = rt.len - along;
  const i = rt.segs.findIndex(s => pr.along <= s.a1 + 1);
  let si = i < 0 ? rt.segs.length - 1 : i;
  // 승차·하차 버튼을 눌렀으면 위치가 아직 그 앞 구간(정류장 앞·내린 정류장)이어도 다음 구간으로 넘어간다
  if (S.forceSeg != null && si < S.forceSeg && along >= rt.segs[S.forceSeg].a0 - 80) si = S.forceSeg;
  const seg = rt.segs[si], next = rt.segs[si + 1];
  S.seg = seg; S.nextSeg = next;
  // 남은 시간: 지금 구간의 남은 비율 + 이후 구간
  const part = seg.a1 > seg.a0 ? (seg.a1 - pr.along) / (seg.a1 - seg.a0) : 0;
  S.eta = segTime(seg, Math.max(0, part)) + rt.segs.slice(si + 1).reduce((a, s) => a + segTime(s, 1), 0);

  if (seg.type === 'WALK') {
    if (seg.access && !seg.refining && !S.dr) { seg.refining = true; refineSeg(si); }
    S.off = pr.d > CFG.OFF ? S.off + 1 : 0;
    if (S.off >= 3 && rt.meta.kind === 'walk' && Date.now() - S.lastReroute > 15000) { reroute(); return; }
    // 경로에서 떨어져 있으면 가까운 경로 지점부터, 아니면 25m 앞 지점을 가리킨다(정류장 너머로는 가리키지 않음)
    const ahead = pr.d > 20 ? pr.along + 5 : pr.along + CFG.LOOK;
    S.target = pointAt(next ? Math.min(ahead, seg.a1) : ahead);
    if (!next && S.remain < CFG.LOOK) S.target = S.dest;
    S.atStop = !!next && seg.a1 - pr.along < 15;
    const turn = rt.turns.find(t => t.along > pr.along + 5 && t.along <= seg.a1);
    S.turnD = turn ? turn.along - pr.along : null;
    S.nextText = turn ? `${fmtM(turn.along - pr.along)} 앞 · ${turn.text}`
      : next ? `${fmtM(seg.a1 - pr.along)} 앞 ${next.stops[0] || '정류장'}에서 ${lineName(next)} 타기` : '';
  } else {
    S.target = null; S.atStop = false;
    const left = seg.a1 - pr.along, key = rt.segs.indexOf(seg);
    // 갈아타는 길에 짧은 도보가 끼어 있어도(지하철 환승 통로 등) 다음에 탈 것을 알려 준다
    const after = rt.segs.slice(rt.segs.indexOf(seg) + 1).find(s => s.type !== 'WALK');
    S.nextText = after ? `내린 뒤 ${lineName(after)}${ro(lineName(after))} 갈아타요` : '내린 뒤 걸어서 목적지로 가요';
    // 정류장 근처를 걷는 것과 구분하려고, 빠르게(시속 15km+) 경로를 따라 25m 넘게 갔거나 300m 넘게 갔을 때만 탄 것으로 본다
    if (!S.boarded.has(key) && (S.dr || (S.fastN >= 2 && pr.along - seg.a0 > 25) || pr.along - seg.a0 > 300)) { S.boarded.add(key); buzz(60); }
    // '곧 내려요'는 내리기 약 90초 전(이 구간 평균 속도로 환산, 최소 400m)에. 지하철은 400m면 30초도 안 남는다
    const warnM = Math.max(CFG.GETOFF, (seg.time ? (seg.a1 - seg.a0) / seg.time : 8) * 90);
    if (S.boarded.has(key) && left < warnM && pr.along - seg.a0 > 50 && !S.alerted.has(key)) {
      S.alerted.add(key);
      const stop = seg.stops[seg.stops.length - 1] || '다음 정류장';
      if (S.dr) showAlarm('info', '곧 내려요! (시간으로 짐작)', `지하라 위치가 안 잡혀요. ${stop}${seg.type === 'SUBWAY' && !/역$/.test(stop) ? '역' : ''} 안내 방송을 잘 들어 주세요`);
      else showAlarm('info', '곧 내려요!', `${stop}에서 내릴 준비를 하세요`);
      buzz([500, 200, 500]); beep(660, 3);
      setTimeout(() => { if (!S.alarming) $('#alarm').hidden = true; }, 6000);
    }
  }
  render();
}
// 대중교통 경로의 직선 도보 구간을 지금 위치에서 출발하는 실제 도보 경로로 바꿔 끼운다
async function refineSeg(si) {
  const rt = S.route, seg = rt.segs[si], end = seg.pts[seg.pts.length - 1];
  const w = await fetchWalk(S.pos, end);
  if (S.route !== rt || !S.nav) return;
  const segs = rt.segs.map((s, i) => ({ ...s, pts: (i === si ? w.pts : s.pts).slice(), access: i === si ? false : s.access }));
  const turns = [...rt.turns.filter(t => t.along < seg.a0), ...w.turns].map(t => ({ p: t.p, text: t.text }));
  const last = segs[segs.length - 1].pts;
  S.route = build(segs[0].pts[0], last[last.length - 1], segs, turns, rt.meta);
  S.along = S.maxAlong = S.route.segs[si].a0;
  clearLines(); drawRoute(S.route); onNavPos();
}
async function reroute() {
  S.lastReroute = Date.now(); S.off = 0;
  toast('경로를 벗어났어요. 새 경로를 찾는 중…');
  S.walk = await fetchWalk(S.pos, S.dest); S.route = S.walk; S.along = S.maxAlong = 0; clearLines(); drawRoute(S.route); onNavPos();
}
function arrive() {
  S.arrived = true; clearAlarm();
  const g = $('#guide'); g.dataset.s = 'done';
  $('#gHead').textContent = '도착했어요!'; $('#gSub').textContent = '안내를 마칠게요. 수고했어요.';
  $('#gRemain').textContent = '0m'; $('#gEta').textContent = '–'; $('#gNext').textContent = ''; $('#boardBtn').hidden = true;
  setArrow(0); buzz([100, 80, 100, 80, 300]); beep(1320, 3);
}

// ---------- 화면 그리기 ----------
function setArrow(diff) { arrowRot += n180(diff - arrowRot); $('#arrow').style.transform = `rotate(${arrowRot}deg)`; }
function diffNow() { return (S.heading == null || !S.target) ? null : n180(bearing(S.pos, S.target) - S.heading); }
const walking = () => S.nav && !S.arrived && S.seg && S.seg.type === 'WALK' && !S.atStop;
function render() {
  if (!S.nav || S.arrived || !S.seg) return;
  const g = $('#guide'), seg = S.seg;
  $('#boardBtn').hidden = true;
  $('#gRemain').textContent = fmtM(S.remain); $('#gEta').textContent = fmtT(S.eta);
  $('#gNext').textContent = S.nextText || '';
  const busSeg = seg.type === 'BUS' ? seg : (seg.type === 'WALK' && S.nextSeg && S.nextSeg.type === 'BUS') ? S.nextSeg : null;
  if (busSeg && !S.boarded.has(S.route.segs.indexOf(busSeg))) wantBus(busSeg, 28000);
  // 버스 정류장으로 걸어가는 중이면(꺾는 곳이 가깝지 않을 때) 버스가 언제 오는지, 지금 걸음으로 탈 수 있는지 알려 준다
  if (seg.type === 'WALK' && !S.atStop && S.nextSeg && S.nextSeg.type === 'BUS' && !(S.turnD != null && S.turnD < 60)) {
    const arr = busArrivals(S.nextSeg), walkSec = Math.max(0, seg.a1 - S.along) / CFG.WALK_MPS;
    if (arr && arr.length) {
      const ok = arr.find(a => a.t >= walkSec - 20), a = ok || arr[0], slack = a.t - walkSec;
      $('#gNext').textContent = !ok ? `${a.route}번 ${fmtArr(a.t)} · 이번 차는 놓칠 것 같아요`
        : `${a.route}번 ${fmtArr(a.t)} · ${slack < 30 ? '조금 서두르세요' : '지금 걸음이면 넉넉해요'}`;
    }
  }
  if (seg.type !== 'WALK' || S.atStop) {
    const ride = seg.type !== 'WALK' ? seg : S.nextSeg, key = S.route.segs.indexOf(ride), waiting = S.atStop || !S.boarded.has(key);
    // 아직 안 탔는데 정류장에서 40m 넘게 멀어졌으면 돌아가라고 알려 준다
    const strayed = seg.type !== 'WALK' && waiting && S.along - seg.a0 > 40;
    g.dataset.s = waiting ? 'board' : 'ride';
    setBadge(ride);
    const col = lineColor(ride); g.style.setProperty('--lc', col); g.style.setProperty('--lci', inkOn(col));
    // 기다릴 땐 '승차', 타고 가는 중엔 '하차' (탄 구간이 확인된 뒤에만 하차)
    const bb = $('#boardBtn'); bb.hidden = false; bb.textContent = waiting ? '승차' : '하차'; bb.dataset.act = waiting ? 'on' : 'off';
    const short = ride.type === 'BUS' && ride.lines.length ? `${ride.lines.slice(0, 2).join('·')}번` : lineName(ride);
    $('#gHead').textContent = waiting ? `${lineName(ride)} 타세요` : `${short} 타고 가는 중`;
    // 정류장 좌표가 없어 남은 정거장 수는 남은 거리 비율로 어림한다
    const span = Math.max(1, ride.a1 - ride.a0), left = ride.a1 - Math.max(S.along, ride.a0), n = ride.stops.length - 1;
    const nLeft = n > 0 ? Math.max(1, Math.ceil(n * left / span)) : 0;
    const last = ride.stops[ride.stops.length - 1] || '내릴 곳';
    // 원 둘레는 이번에 탄 구간을 얼마나 왔는지 노선색으로 채운다
    $('.ring').style.setProperty('--p', waiting ? 0 : Math.min(1, Math.max(0, 1 - left / span)).toFixed(3));
    if (n > 0) { $('#rNum').textContent = waiting ? n : nLeft; $('#rLbl').textContent = waiting ? '정거장 가요' : '정거장 남았어요'; }
    else { const d = fmtM(left), u = d.match(/[a-z]+$/)[0]; $('#rNum').textContent = d.slice(0, -u.length); $('#rLbl').textContent = u + (waiting ? ' 가요' : ' 남았어요'); }
    // 지하철은 타는 쪽(승강장)을 헷갈리기 쉬워 다음 역 방향을 같이 알려 준다
    const dir = ride.type === 'SUBWAY' && ride.stops[1] ? ` · ${ride.stops[1]} 방향` : '';
    const st0 = stopName(ride, ride.stops[0]);
    // 버스를 기다리는 중이면 실제 도착 예정을 보여 준다
    const arr = waiting && ride.type === 'BUS' ? busArrivals(ride) : null;
    const soon = arr && arr[0] ? `${arr[0].route}번 ${arr[0].t <= 60 ? '곧 도착해요' : fmtArr(arr[0].t) + ' 도착'}${arr[0].n ? ` · ${arr[0].n}정거장 전` : ''}` : '';
    $('#gSub').textContent = strayed ? `정류장에서 멀어졌어요 · ${st0}${ro(st0)} 돌아가세요`
      : waiting ? (soon || `${ride.stops[0] || '이 정류장'}에서 기다리세요${dir}`) : `${last}에서 내려요${S.dr ? ' · 시간으로 짐작 중' : ''}`;
    if (waiting) $('#gNext').textContent = `${last}에서 내려요`;
    return;
  }
  const diff = diffNow();
  if (diff == null) {
    g.dataset.s = 'wait'; if (S.target) setArrow(bearing(S.pos, S.target));
    $('#gHead').textContent = '방향을 찾는 중'; $('#gSub').textContent = '폰을 앞으로 들고 몇 걸음 걸어 보세요 (화살표는 북쪽 기준)';
    return;
  }
  setArrow(diff);
  const a = Math.abs(diff), side = diff > 0 ? '오른쪽' : '왼쪽';
  const toStop = S.nextSeg ? `${stopName(S.nextSeg, S.nextSeg.stops[0])} 쪽으로 걸어가세요` : '화살표 쪽으로 쭉 걸어가세요';
  if (a <= CFG.OK) { g.dataset.s = 'ok'; $('#gHead').textContent = '이 방향이 맞아요'; $('#gSub').textContent = S.offD > 20 ? '화살표를 따라 길로 돌아가세요' : toStop; }
  else if (a <= CFG.WARN) { g.dataset.s = 'warn'; $('#gHead').textContent = `${side}으로 조금 도세요`; $('#gSub').textContent = `${Math.round(a)}° 정도 틀어져 있어요`; }
  else { g.dataset.s = 'bad'; $('#gHead').textContent = a > 140 ? '반대 방향이에요!' : `${side}으로 도세요!`; $('#gSub').textContent = `몸을 ${side}으로 ${Math.round(a)}° 돌리세요`; }
}

function showAlarm(kind, head, sub) {
  $('#alarm').className = kind === 'info' ? 'info' : '';
  $('#aHead').textContent = head; $('#aSub').textContent = sub; $('#alarm').hidden = false;
}
// 경고 판단은 일정 간격으로: 잠깐 흔들린 건 무시하고, 틀린 방향이 1.2초 이어지면 진동+경고
function alarmTick() {
  if (!walking()) { if (S.alarming) clearAlarm(); return; }
  const diff = diffNow(); if (diff == null) return;
  const a = Math.abs(diff), now = Date.now(), sub = `화살표를 따라 ${diff > 0 ? '오른쪽' : '왼쪽'}으로 ${Math.round(a)}° 돌아서세요`;
  if (a > CFG.WARN) {
    if (!S.wrongSince) S.wrongSince = now;
    if (now - S.wrongSince >= CFG.DELAY && now - S.lastAlarm >= CFG.REPEAT) {
      S.lastAlarm = now; S.alarming = true;
      showAlarm('bad', '방향이 틀렸어요!', sub);
      buzz([300, 120, 300, 120, 300]); beep();
    } else if (S.alarming) $('#aSub').textContent = sub;
  } else if (a < CFG.CLEAR) {
    S.wrongSince = 0;
    if (S.alarming) { clearAlarm(); buzz(60); toast('좋아요, 다시 맞는 방향이에요', 1600); }
  }
}
function clearAlarm() { S.alarming = false; S.wrongSince = 0; $('#alarm').hidden = true; }
setInterval(alarmTick, 250);

// 지하철은 땅속에서 GPS가 끊긴다. 정확한 위치가 20초 넘게 안 오면 카카오가 준 구간 소요시간으로 어디쯤인지 짐작해
// 화면과 '곧 내려요' 알림을 이어 간다. 기다린 시간을 0으로 잡아 실제보다 조금 일찍 알린다(늦는 것보다 안전)
function deadReckon() {
  if (!S.nav || S.arrived || !S.route || S.route.meta.kind !== 'transit' || !S.seg) return;
  const now = Date.now(), segs = S.route.segs;
  if (!S.dr) {
    if (now - S.lastFixT < CFG.STALE) return;
    const si = segs.indexOf(S.seg);
    const cand = S.seg.type === 'SUBWAY' ? si : (S.seg.type === 'WALK' && S.nextSeg && S.nextSeg.type === 'SUBWAY' && S.seg.a1 - S.along < 200) ? si + 1 : -1;
    if (cand < 0) return;
    const t0 = S.boardAt && S.boardAt.key === cand ? Math.max(S.boardAt.t, S.lastFixT) : S.lastFixT;
    // 열차 구간이면 거기서부터, 역으로 걸어가는 중(환승 통로 포함)이면 남은 걷는 시간부터 센다
    S.dr = cand === si ? { t0, al0: Math.max(S.along, segs[cand].a0), si: cand } : { t0, al0: S.along, si };
    toast('지하라 위치가 안 잡혀요. 열차 시간으로 어디쯤인지 짐작해 알려 드릴게요', 4500);
  }
  // 지하철과 그 사이 환승 통로만 따라간다(버스·마지막 도보는 지상이라 GPS가 다시 잡힌다)
  let t = (now - S.dr.t0) / 1000, al = S.dr.al0;
  for (let i = S.dr.si; i < segs.length; i++) {
    const s = segs[i];
    if (s.type === 'BUS' || (s.type === 'WALK' && !(segs[i + 1] && segs[i + 1].type === 'SUBWAY'))) break;
    const from = Math.max(al, s.a0), len = s.a1 - from, full = s.a1 - s.a0, dur = segTime(s, full > 0 ? len / full : 0);
    if (t < dur) { al = from + (dur > 0 ? len * t / dur : len); break; }
    t -= dur; al = s.a1;
  }
  applyAlong(al, 0);
}
setInterval(deadReckon, 2000);

// ---------- 안내 시작·종료 ----------
$('#go').onclick = async () => {
  unlockAudio(); await enableSensors(); keepAwake();
  if (!S.route) return;
  S.nav = true; S.arrived = false; S.follow = true; resetTrack(); S.lastFixT = Date.now();
  document.body.classList.add('nav'); $('#guide').hidden = false; $('#guide').dataset.s = 'wait';
  // 지도 영역이 줄어든 뒤에 내 위치를 가운데로 맞춘다(바로 맞추면 줄기 전 크기 기준이라 화면 밖으로 밀린다)
  const center = () => { if (!S.nav) return; map.relayout(); setView(S.pos, 2); };
  center(); requestAnimationFrame(() => requestAnimationFrame(center)); setTimeout(center, 400);
  buzz(40); onNavPos();
};
function stopNav() {
  S.nav = false; clearAlarm();
  document.body.classList.remove('nav'); $('#guide').hidden = true;
  if (wake) { wake.release(); wake = null; }
  map.relayout();
  if (S.route) fitPts(S.route.pts);
}
$('#stop').onclick = () => { stopNav(); if (S.arrived) cancelDest(); };
// 승차·하차 버튼: 자동 판단(속도·위치)을 기다리지 않고 바로 넘어간다.
// 승차: 지하철이면 누른 시각부터 시간을 재서 내릴 역을 짐작한다. 하차: 다음 구간(걷기·환승) 안내로 넘어간다
$('#boardBtn').onclick = () => {
  if (!S.nav || !S.seg) return;
  const segs = S.route.segs, now = Date.now();
  if ($('#boardBtn').dataset.act === 'off') {
    const key = segs.indexOf(S.seg); if (S.seg.type === 'WALK' || key < 0) return;
    S.alerted.add(key); S.dr = null; S.lastFixT = now; clearAlarm();
    if (key + 1 < segs.length) S.forceSeg = key + 1;
    const after = segs.slice(key + 1).find(s => s.type !== 'WALK');
    buzz(60); toast(after ? `하차 확인! ${lineName(after)} 타는 곳으로 안내할게요` : '하차 확인! 이제 걸어서 목적지로 안내할게요', 3000);
    applyAlong(Math.max(S.along, S.seg.a1 + 2), S.offD || 0);
    return;
  }
  const ride = S.seg.type !== 'WALK' ? S.seg : S.nextSeg, key = segs.indexOf(ride);
  if (!ride || key < 0) return;
  S.boarded.add(key); S.forceSeg = key; S.boardAt = { key, t: now };
  if (S.dr) S.dr = { t0: now, al0: ride.a0, si: key }; // 이미 지하에서 짐작 중이면 누른 시각부터 다시 잰다
  buzz(60); unlockAudio();
  toast(ride.type === 'SUBWAY' ? '탑승 확인! 지하에서도 시간으로 내릴 역을 알려 드려요' : '탑승 확인! 내리기 전에 알려 드릴게요', 3000);
  if (S.dr) deadReckon(); else applyAlong(Math.max(S.along, ride.a0), S.offD || 0);
};
$('#mute').onclick = () => { S.sound = !S.sound; $('#mute').textContent = S.sound ? '소리 켬' : '소리 끔'; if (S.sound) { unlockAudio(); beep(880, 1); } };
function cancelDest() {
  S.req++; S.dest = null; S.walk = null; S.transit = []; S.route = null; clearLines();
  if (destOv) destOv.setMap(null);
  $('#sheet').hidden = true; document.body.classList.remove('sheet');
}
$('#cancel').onclick = cancelDest;
$('#locate').onclick = () => { if (S.pos) { S.follow = true; setView(S.pos, Math.min(map.getLevel(), 3)); } else toast('아직 내 위치를 찾는 중이에요'); };

// ---------- 데모 모드: 센서 없이 PC에서도 체험 ----------
function startDemo() {
  S.demo = true; document.body.classList.add('demo');
  setPos(S.pos || center(), 5, null, 0);
  setHeading(S.heading ?? 0, 'demo');
  toast('데모: 지도를 누르면 내 위치가 옮겨지고, 위 버튼이나 ← → ↑ 키로 돌고 움직여요', 5000);
}
const demoTurn = d => { if (S.demo) { setHeading(n360((S.heading ?? 0) + d), 'demo'); alarmTick(); } };
// 타는 중에는 경로를 따라 움직이고, 걸을 때는 몸이 향한 쪽으로 움직인다
const demoMove = () => {
  if (!S.demo || !S.pos) return;
  if (S.nav && S.seg && (S.seg.type !== 'WALK' || S.atStop)) { setPos(pointAt(S.along + 150), 5, null, 12); return; }
  setPos(move(S.pos, S.heading ?? 0, 10), 5, null, 1.2);
};
$('#demoBtn').onclick = startDemo;
$('#dl').onclick = () => demoTurn(-30); $('#dr').onclick = () => demoTurn(30); $('#dw').onclick = demoMove;
addEventListener('keydown', e => {
  if (!S.demo || e.target.tagName === 'INPUT') return;
  if (e.key === 'ArrowLeft') demoTurn(-15); else if (e.key === 'ArrowRight') demoTurn(15); else if (e.key === 'ArrowUp') demoMove(); else return;
  e.preventDefault();
});

// ---------- 시작 ----------
loadKakao().then(() => {
  initMap();
  if (S.pos) { const p = S.pos; S.pos = null; setPos(p, 10); }
  if (location.hash === '#demo') { startDemo(); window.ddokDemo = { S, setPos, pointAt }; } // 데모에서만 쓰는 시험용 손잡이
  if (!PROXY) toast('길찾기 중계 서버가 아직 없어요. 도보는 OpenStreetMap 경로로 안내해요.', 4000);
}).catch(e => setup(e.message === 'nokey'
  ? 'config.js에 카카오 JavaScript 키를 넣어 주세요.'
  : '카카오 지도를 불러오지 못했어요. 카카오 개발자 콘솔에 이 사이트 주소(' + location.origin + ')가 등록돼 있는지 확인해 주세요.'));
startGeo();
}
