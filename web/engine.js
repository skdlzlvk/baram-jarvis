/* 바람 자비스 엔진
   도감 자료(data/*.json)를 읽어 이름 찾기표를 만들고, 들은 말을 "무엇을(대상) + 무엇이 궁금한지(초점)"로 풀어낸다.
   화면·음성은 ui.js 가 맡고, 여기는 순수 계산만 한다. */
(() => {
'use strict';
const J = window.Jarvis = {};
const D = J.D = {};
J.XMUL = { lo: 3, hi: 2 };          // 경험치 배율 (99 미만 / 99 이상) — 도감과 같은 값, 도감 app.js 에서 다시 읽음
let BLK = {};                        // 지금 게임에서 막힌 콘텐츠 (도감 app.js 의 BLK)

/* ---------- 숫자·한글 도구 ---------- */
const fmt = J.fmt = n => n == null ? '–' : Number(n).toLocaleString('ko-KR');
J.kn = v => {                        // 10만 이상은 만/억/조 묶음 (게임 표기와 같은 규칙)
  v = Math.max(0, Math.floor(v));
  if (v < 100000) return fmt(v);
  let s = '';
  for (const [u, t] of [[1e12, '조'], [1e8, '억'], [1e4, '만'], [1, '']]) { const q = Math.floor(v / u); v -= q * u; if (q) s += q + t; }
  return s;
};
const DG = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'], UN = ['', '십', '백', '천'];
const sino4 = x => { let s = ''; const t = String(x); for (let i = 0; i < t.length; i++) { const d = +t[i], p = t.length - 1 - i; if (d) s += (d === 1 && p > 0 ? '' : DG[d]) + UN[p]; } return s; };
const sino = str => {                // "80" → "팔십": 음성 인식이 숫자로 적든 한글로 적든 같은 열쇠가 되게
  const n = parseInt(str, 10);
  if (!(n >= 0) || str.length > 8) return str;
  if (n === 0) return '영';
  const man = Math.floor(n / 10000), rest = n % 10000;
  return (man ? (man === 1 ? '' : sino4(man)) + '만' : '') + sino4(rest);
};
const nk = J.nk = s => String(s ?? '').toLowerCase().replace(/\d+/g, sino).replace(/[^가-힣a-z]/g, '');
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const JUNG = 'ㅏㅐㅑㅒㅓㅐㅕㅒㅗㅘㅙㅙㅛㅜㅝㅙㅟㅠㅡㅢㅣ';   // ㅔ→ㅐ, ㅖ→ㅒ, ㅚ·ㅞ→ㅙ : 소리가 같은 모음은 한 글자로 (받아쓰기 흔들림)
const JONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const jamo = s => { let o = ''; for (const ch of s) { const c = ch.charCodeAt(0) - 0xAC00; o += c >= 0 && c < 11172 ? CHO[Math.floor(c / 588)] + JUNG[Math.floor((c % 588) / 28)] + JONG[c % 28] : ch; } return o; };
const hasJong = w => { const c = w.charCodeAt(w.length - 1) - 0xAC00; return c >= 0 && c < 11172 ? c % 28 !== 0 : /[013678lmnr]$/i.test(w); };
const josa = J.josa = (w, pair) => {
  const [a, b] = pair.split('/'), s = String(w), c = s.charCodeAt(s.length - 1) - 0xAC00;
  if (a === '으로' && c >= 0 && c < 11172 && c % 28 === 8) return s + b;      // ㄹ 받침 뒤에는 '로' (어검술로)
  return s + (hasJong(s) ? a : b);
};
const clip = (s, n) => s.length > n ? s.slice(0, n - 1).replace(/[\s,.]+$/, '') + '…' : s;

/* 소리 열쇠: 받아쓰기가 흔히 헷갈리는 소리를 하나로 묶는다 — 된소리·거센소리→예사소리(퀘/깨/케), 받침은 대표음, ㅎ·첫소리 ㅇ 은 뺌(자호굴/자오굴, 적호/저코)
   이렇게 하면 "왕깨"·"왕께"가 "왕퀘"와, "저코"가 "적호"와 거의 같은 글자열이 된다 */
const SOFT = { 'ㄲ': 'ㄱ', 'ㅋ': 'ㄱ', 'ㄸ': 'ㄷ', 'ㅌ': 'ㄷ', 'ㅃ': 'ㅂ', 'ㅍ': 'ㅂ', 'ㅆ': 'ㅅ', 'ㅉ': 'ㅈ', 'ㅊ': 'ㅈ', 'ㅇ': '', 'ㅎ': '' };
const SJUNG = 'ㅏㅐㅑㅒㅓㅐㅕㅒㅗㅘㅙㅙㅛㅜㅝㅙㅟㅠㅡㅣㅣ';
const SJONG = ['', 'ㄱ', 'ㄱ', 'ㄱ', 'ㄴ', 'ㄴ', 'ㄴ', 'ㄷ', 'ㄹ', 'ㄱ', 'ㅁ', 'ㄹ', 'ㄹ', 'ㄹ', 'ㅂ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅂ', 'ㄷ', 'ㄷ', 'ㅇ', 'ㄷ', 'ㄷ', 'ㄱ', 'ㄷ', 'ㅂ', ''];
const sound = s => { let o = ''; for (const ch of s) { const c = ch.charCodeAt(0) - 0xAC00; if (c < 0 || c >= 11172) { o += ch; continue; } const ci = CHO[Math.floor(c / 588)]; o += (SOFT[ci] != null ? SOFT[ci] : ci) + SJUNG[Math.floor((c % 588) / 28)] + SJONG[c % 28]; } return o; };

/* 가장 가까운 부분 문자열까지의 편집 거리 (Sellers). maxErr 넘으면 큰 값. anchored: 글의 첫머리에서 시작하는 것만 */
let bufA = new Uint16Array(128), bufB = new Uint16Array(128);
function fuzzyIn(pat, text, maxErr, anchored) {
  const m = pat.length, n = text.length;
  if (m - maxErr > n) return maxErr + 1;
  if (m + 1 > bufA.length) { bufA = new Uint16Array(m + 64); bufB = new Uint16Array(m + 64); }
  let prev = bufA, cur = bufB;
  for (let i = 0; i <= m; i++) prev[i] = i;
  let best = prev[m];
  for (let j = 1; j <= n; j++) {
    cur[0] = anchored ? j : 0;
    const tc = text.charCodeAt(j - 1);
    for (let i = 1; i <= m; i++) {
      let v = prev[i - 1] + (pat.charCodeAt(i - 1) === tc ? 0 : 1);
      if (prev[i] + 1 < v) v = prev[i] + 1;
      if (cur[i - 1] + 1 < v) v = cur[i - 1] + 1;
      cur[i] = v;
    }
    if (cur[m] < best) best = cur[m];
    const t = prev; prev = cur; cur = t;
  }
  return best;
}

/* ---------- 자료 읽기 ---------- */
const E = J.entities = [];
const REF = new Map();
J.get = (type, id) => REF.get(type + ':' + id);
J.isOff = (k, key) => (BLK[k] || []).includes(String(key));

function addE(type, id, name, ref, aliases) {
  const e = { type, id, name, ref, keys: [], off: false };
  const seen = new Set();
  [name, ...(aliases || [])].forEach((a, i) => {
    const k = nk(a);
    if (!k || seen.has(k)) return;
    seen.add(k);
    e.keys.push({ k, j: jamo(k), s: sound(k), L: k.length, alias: i > 0 });
  });
  if (!e.keys.length) return null;
  E.push(e); REF.set(type + ':' + id, e);
  return e;
}

const baseOf = J.baseOf = n => (n.replace(/\s*\d+\s*층$/, '').replace(/[\d\-\s]+$/, '') || n);
const EVENT_ALIAS = { '남북무한대전': ['남북대전', '무한대전', '남북전'], '공성전': ['공성'], '이민족 침입': ['이민족'], '윤도 보물찾기': ['보물찾기', '윤도'] };
const QUEST_ALIAS = { '초보자 길': ['초보 퀘스트', '초보자 퀘스트', '튜토리얼'] };
// 마을 맵: 도감 이름에는 나라가 붙어 있지만("고구려졸본성", "부여송원성") 말할 때는 "졸본성", "송원성", "천안궁"
//   (두 글자 "평양", "집안" 은 평소 말과 겹쳐서 열쇠로 쓰지 않음)
const TOWN_NAT = /^(고구려|부여)(\S{2,}성)$/;
// 리파인에서 이름만 바뀐 맵: [도감 이름, 클래식 지도 이름]. 클래식 "고구려흉가1~8"(국내성 (34, 62)로 들어감)은 도감의 "국내성흉가1~8"
//   (여덟 층 모두 크기가 같음). 이름이 달라 국내성흉가에 가는 길이 없다고 했고, "흉가"를 물으면 국내성의 흉가를 빼고 골랐음
//   (2026-12-16 "졸본성에 있어 근데 흉가를 가고 싶어서 이야기하니까 국내성흉가를 가게 하네")
const NAV_RENAME = [[/^국내성흉가(\d+)$/, '고구려흉가$1']];
const townAlias = nm => { const m = TOWN_NAT.exec(nm); if (!m) return null; const s = m[2].slice(0, -1); return s.length >= 3 ? [m[2], s] : [m[2]]; };
const townSay = J.townSay = nm => { const m = TOWN_NAT.exec(nm || ''); return m ? m[2] : nm; };

J.load = async () => {
  const get = async (f, optional) => {
    try { const r = await fetch('data/' + f, { cache: 'no-store' }); if (!r.ok) throw new Error(f); return await r.json(); }
    catch (err) { if (optional) return null; throw new Error(f); }
  };
  const [N, IT, SP, W, Q, A, NT, JB, ART, DC, NV, H9] = await Promise.all([
    get('names.json'), get('items.json'), get('spells.json'), get('world.json'), get('quests.json'), get('ach.json'),
    get('notice.json', 1), get('jobs.json', 1), get('art.json', 1), get('discord.json', 1), get('nav.json', 1), get('hunt99.json', 1)]);
  Object.assign(D, { N, IT, SP, W, Q, A, NT, JB, ART: ART || { icon: {}, wear: {} } });
  try {   // 막힌 콘텐츠 목록과 경험치 배율은 도감 코드 안에 있어 글자로 찾아 읽는다. 못 읽으면 기본값
    const t = await (await fetch('data/dogam-app.js.txt', { cache: 'no-store' })).text();
    const m = /const BLK = (\{.*?\});/.exec(t);
    if (m) BLK = JSON.parse(m[1]);
    const x = /const XMUL = \{\s*lo:\s*(\d+),\s*hi:\s*(\d+)\s*\}/.exec(t);
    if (x) J.XMUL = { lo: +x[1], hi: +x[2] };
  } catch (err) { /* 기본값 */ }
  build();
  buildNews(DC);
  buildHunts();          // 공식 입장 레벨을 공식 디스코드 글에서 읽으므로 글을 푼 뒤에
  buildNav(NV);          // 길찾기: 클래식 지도의 포탈 (없으면 길찾기만 빠짐)
  build99(H9);           // 99 이후 체력·마력 사냥터: 도감 대미지 계산기로 잰 표 (없으면 레벨로만 고름)
  buildXc();             // 필요 경험치: 도감 승급 표로 체력 표가 맞는지 확인하고 직업별 마력 표를 만듦
  J.ready = true;
  return { asOf: NT && NT.today, count: E.length, news: NEWS.asOf, posts: NEWS.posts.length };
};

function build() {
  E.length = 0; REF.clear();
  GULS = null; ALLK = null; TOWNS = null;          // 이름으로 만든 캐시(굴 이름·이름 열쇠 모음·도성 이름)도 새 자료로 다시 만들게
  const { N, IT, SP, W, Q, A, NT, JB } = D;
  // 아이템 + 조합 (cr = 이 물건을 만드는 조합, mt = 이 물건이 재료인 조합)
  D.items = new Map(IT.items.map(o => [o.id, o]));
  for (const o of IT.items) { delete o.cr; delete o.mt; }
  IT.recipes.forEach((r, k) => {
    r.k = k;
    for (const [i] of r.s) { const x = D.items.get(i); if (x) (x.cr ||= []).push(k); }
    for (const [i] of r.c) { const x = D.items.get(i); if (x && !(x.mt || []).includes(k)) (x.mt ||= []).push(k); }
  });
  for (const o of IT.items) { const e = addE('item', o.id, o.n, o); if (e) e.off = J.isOff('item', o.id); }
  // 퀘스트: "고구려왕 임무" → 왕퀘스트·왕임무 같은 줄임말도 열쇠로
  D.quests = new Map(Q.quests.map(q => [q.id, q]));
  D.qpn = Q.pn || {};
  for (const q of Q.quests) {
    const al = [];
    const base = q.n.replace(/\s*\(.*?\)\s*/g, ' ').trim();
    if (base !== q.n) al.push(base);
    const core = base.replace(/\s*(임무|퀘스트)$/, '');
    al.push(core + ' 퀘스트');
    if (core !== base) al.push(core);
    const m = /^(.*?)(왕|황제)\s*임무$/.exec(base);
    if (m) al.push(m[2] + ' 퀘스트', m[2] + ' 임무', m[2] + '의 임무');
    if (QUEST_ALIAS[q.n]) al.push(...QUEST_ALIAS[q.n]);
    const e = addE('quest', q.id, q.n, q, al);
    if (e) e.off = J.isOff('quest', q.id);
  }
  D.spells = new Map(SP.spells.map(s => [s.id, s]));
  for (const s of SP.spells) { const e = addE('spell', s.id, s.n, s); if (e) e.off = J.isOff('spell', s.id); }
  D.mobs = new Map(W.mobs.map(m => [m.id, m]));
  for (const m of W.mobs) addE('mob', m.id, m.n, m);
  D.npcs = new Map(W.npcs.map(n => [n.id, n]));
  for (const n of W.npcs) { const e = addE('npc', n.id, n.n, n); if (e) e.off = J.isOff('npc', n.id); }
  // 지역: 맵 이름 끝의 번호·층을 뗀 이름("고구려자호굴10" → "고구려자호굴")과 도감의 지역 묶음
  const areas = new Map();
  const put = (nm, k, alias) => { if (!nm) return; let a = areas.get(nm); if (!a) areas.set(nm, a = { n: nm, maps: new Set(), names: new Set() }); a.maps.add(k); if (alias) a.names.add(alias); };
  W.maps.forEach((m, k) => { m.k = k; put(m.b, k, m.n); });
  // 도감 이름표(alias)에 빠진 맵 (2026-12-16 확인: 일본신궁 하나 — "일본신궁 가는 길"이 일본표신궁으로 갔음): 맵 이름으로 넣어 둠
  W.maps.forEach((m, k) => { if (m.n && W.alias[m.n] == null) W.alias[m.n] = k; });
  for (const [nm, k] of Object.entries(W.alias)) put(baseOf(nm), k, nm);
  D.areas = new Map();
  // 나라를 뗀 긴 이름도 열쇠로: "비밀세작의집"(부여비밀세작의집). 여섯 글자 이상이고 한 나라에만 있으며 굴이 아닌 것만
  //   (2026-12-15 시험: "비밀 세자 개집 가는 법"처럼 조금 틀리게 들으면 앞의 "부여"가 없어 소리로도 못 찾았음. 굴은 마을마다 있는 묶음으로 따로 찾음)
  const NAT = /^(고구려|부여)(\S{6,})$/, natN = new Map();
  for (const nm of areas.keys()) { const m = NAT.exec(nm); if (m) natN.set(m[2], (natN.get(m[2]) || 0) + 1); }
  const natAlias = nm => { const m = NAT.exec(nm); return m && natN.get(m[2]) === 1 && !/굴$/.test(m[2]) ? [m[2]] : undefined; };
  for (const [nm, a] of areas) {
    if (nm === '기타') continue;                                   // 도감의 "그 밖의 맵" 묶음: 찾을 이름이 아님
    if (a.names.size <= 1 && W.alias[nm] != null) continue;      // 맵 하나뿐이면 맵 카드로 충분
    const ref = { n: nm, maps: [...a.maps], names: [...a.names] };
    D.areas.set(nm, ref);
    addE('area', nm, nm, ref, natAlias(nm));
  }
  for (const [nm, k] of Object.entries(W.alias)) {
    const b = baseOf(nm);
    const e = addE('map', nm, nm, { n: nm, k, area: D.areas.has(b) && b !== nm ? b : null }, townAlias(nm));
    if (e) e.off = J.isOff('map', nm);
  }
  // 퀘스트마다 "무엇과 얽혀 있는지"(글·장소·NPC·몬스터·아이템)를 모아 둠 → "용궁 퀘스트", "용왕 퀘스트" 처럼 이름에 없는 말로도 찾게
  for (const q of Q.quests) {
    const maps = new Set(), regions = new Set(), npcs = new Set(), mobs = new Set(), items = new Set();
    let txt = q.n;
    const place = s => String(s || '').split('/').forEach(m => { m = m.trim(); if (!m) return; maps.add(m); const k = W.alias[m]; if (k != null && W.maps[k].b) regions.add(W.maps[k].b); });
    for (const s of q.st || []) { txt += ' ' + (s.g || ''); place(s.map); if (s.npc) npcs.add(s.npc); }
    const d = q.d;
    if (d) {
      if (d.start) { txt += ' ' + (d.start.how || ''); place(d.start.map); if (d.start.npc) npcs.add(d.start.npc); }
      for (const s of d.steps || []) {
        txt += ' ' + (s.do || '') + ' ' + (s.note || '');
        (s.maps || []).forEach(place); if (s.npc) npcs.add(s.npc);
        (s.mobs || []).forEach(m => mobs.add(m));
        for (const L of [s.items, s.keep, s.reward && s.reward.items]) (L || []).forEach(([i]) => items.add(i));
      }
    }
    q.rel = { txt: nk(txt), maps, regions, npcs, mobs, items };
  }
  for (const a of A.ach) addE('ach', a.id, a.n, a, a.st.map(s => s.t));
  for (const c of (JB ? JB.classes : [])) addE('job', c.id, c.n + ' 승급', c, [c.n + ' 전직', ...c.rows.map(r => r.n), ...c.rows.map(r => r.n + ' 승급'), ...c.rows.map(r => c.n + ' ' + r.t + '차')]);
  if (NT) {
    (NT.events || []).forEach((ev, i) => addE('event', 'e' + i, ev.n, Object.assign({ dated: true }, ev), [ev.n.replace(/\s*(명절\s*)?(행사|이벤트)$/, '')]));
    (NT.regular || []).forEach((ev, i) => { const e = addE('event', 'r' + i, ev.n, Object.assign({ dated: false }, ev), EVENT_ALIAS[ev.n]); if (e) e.off = J.isOff('event', ev.n); });
  }
}

/* ---------- 레벨에 맞는 사냥터 ----------
   도감에는 사냥터마다 몇 레벨용인지 적혀 있지 않다. 그래서
   1) 공식 디스코드 업데이트의 "던전 입장 레벨 제한"(사슴굴 10 … 흉가 90)에 나온 굴은 그 레벨을 그대로 쓰고,
   2) 나머지 굴은 일반 몬스터(보스 빼고)의 체력과 방어를 그 공식 굴들과 견줘 "몇 레벨 굴 정도인지" 어림한다.
   "가장 좋은 곳" = 그 레벨에 들어갈 만한 굴 가운데 같은 시간에 경험치를 가장 많이 버는 곳.
     한 마리 잡는 시간 = (몬스터의 실제 체력 ÷ 그 레벨의 한 방 피해)타 + 다음 몬스터를 찾아가는 시간(2타로 셈)
     한 방 피해는 "공식 입장 레벨에 막 이른 사람이 그 굴의 일반 몬스터를 6타쯤에 잡는다"에 맞춤.
   직업·장비는 모르므로 모두 어림값이다. 화면에도 공식 레벨과 어림 레벨을 나눠 보여 준다. */
const HUNT_OFFICIAL = '사슴굴 10 / 곰굴 15 / 여우굴 20 / 돼지굴 25 / 자호굴 30 / 전갈굴·사마귀굴 45 / 인형굴·유령굴·해골굴 50 / 흑령굴·흑해골굴 55 / 물망동·백륜동 65 / 비밀세작 80 / 흉가 90';
const HUNT_HITS = 6, HUNT_WALK = 2, LV_TOP = 99;
const HUNT = J.hunts = { areas: [], knots: [], from: '' };
const median = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return !n ? 0 : n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
// 방어가 낮을수록(음수) 피해가 덜 들어간다: 방어 −20 이면 체력의 1/0.8 배를 깎아야 하는 것으로 셈
const toughOf = (hp, ac) => hp / Math.max(0.05, (100 + Math.max(-95, Math.min(100, ac || 0))) / 100);
function officialHunt() {
  const read = s => [...String(s).matchAll(/([가-힣]+(?:·[가-힣]+)*)\s*(\d{1,3})\s*(?=\/|$)/g)].flatMap(m => m[1].split('·').map(n => [n, +m[2]]));
  for (const p of NEWS.posts) {             // 새 글 먼저: 나중에 또 바뀌면 새 값을 씀
    const i = p.lines.findIndex(l => /입장\s*레벨\s*제한/.test(l.s));
    if (i < 0) continue;
    const pairs = read(p.lines.slice(i, i + 4).map(l => l.s).filter(s => /\d\s*\//.test(s)).join(' / '));
    if (pairs.length >= 5) return { pairs, from: `공식 디스코드 ${+p.d.slice(5, 7)}월 ${+p.d.slice(8, 10)}일 업데이트` };
  }
  return { pairs: read(HUNT_OFFICIAL), from: '공식 디스코드 11월 16일 업데이트' };
}
function buildHunts() {
  const W = D.W, by = new Map(), tg = o => o.tg || [];
  W.maps.forEach((m, k) => {                // 맵 이름 끝의 번호를 뗀 이름이 같은 맵들 = 굴 하나 ("문어장군굴01~10")
    if (!m.m || !m.m.length) return;
    const n = baseOf(m.n);
    let g = by.get(n);
    if (!g) by.set(n, g = { n, b: m.b, ks: [], ids: new Set() });
    g.ks.push(k); for (const id of m.m) g.ids.add(id);
  });
  const areas = [];
  for (const g of by.values()) {
    const all = [...g.ids].map(id => D.mobs.get(id)).filter(Boolean);
    const reg = all.filter(o => !tg(o).includes('보스') && !tg(o).includes('이벤트전용')).sort((a, c) => a.hp - c.hp);
    if (!reg.length) continue;
    const xs = reg.map(o => o.x || 0), hs = reg.map(o => o.hp || 0), hp = median(hs), ac = median(reg.map(o => o.ac || 0));
    if (!Math.max(...xs) || !hp) continue;           // 경험치를 주지 않는 곳(마을·연습장 따위)은 사냥터가 아님
    if (reg.every(o => tg(o).includes('퀘스트'))) continue;      // 퀘스트 몬스터만 나오는 곳(초보미궁·남경…)
    const x = median(xs), tough = toughOf(hp, ac);
    if (x / tough > 50) continue;            // 체력에 비해 경험치가 터무니없이 많은 곳(문려비밀통로: 보통 굴의 수십 배)은 도감 숫자만으로는 견줄 수 없음
    const one = g.ks.length === 1 ? W.maps[g.ks[0]].n : '';
    areas.push({ n: g.n, disp: one || g.n, go: D.areas.has(g.n) ? ['area', g.n] : ['map', one || W.maps[g.ks[0]].n], b: g.b, ks: g.ks,
      reg: reg.map(o => o.id), boss: all.filter(o => tg(o).includes('보스')).map(o => o.id),
      x, xr: [Math.min(...xs), Math.max(...xs)], hp, hpr: [Math.min(...hs), Math.max(...hs)], ac, tough,
      aggro: reg.some(o => tg(o).includes('선공')), pk: /^pk/i.test(g.n), key: reg.map(o => o.id).sort((a, c) => a - c).join(','), lv: 0, off: false, over: false });
  }
  // 1) 공식 입장 레벨: "자호굴" → 고구려자호굴·부여자호굴·개주자호굴…, "비밀세작" → 개주비밀세작의집… 도 같은 굴
  //    ("해골굴"을 찾을 때 "흑해골굴"은 빼고, 이름만 같은 다른 지역의 굴 "백호지하사마귀굴"도 뺌: 그 이름이 가장 많이 나오는 지역의 것만)
  const { pairs, from } = officialHunt();
  HUNT.from = from;
  HUNT.official = pairs;
  const pts = new Map(), hits = pairs.map(([nm]) => {
    const longer = pairs.map(p => p[0]).filter(o => o !== nm && o.includes(nm));
    return areas.filter(a => a.n.includes(nm) && !longer.some(o => a.n.includes(o)));
  });
  const regionCount = new Map();
  for (const h of hits) for (const a of h) regionCount.set(a.b, (regionCount.get(a.b) || 0) + 1);
  pairs.forEach(([nm, lv], i) => {
    if (!hits[i].length) return;
    const cnt = new Map();
    for (const a of hits[i]) cnt.set(a.b, (cnt.get(a.b) || 0) + 1);
    const exact = hits[i].find(a => a.n.replace(/^pk/i, '') === nm);
    const b = exact ? exact.b : [...cnt].sort((p, q) => q[1] - p[1] || regionCount.get(q[0]) - regionCount.get(p[0]))[0][0];
    const hit = hits[i].filter(a => a.b === b);
    for (const a of hit) { a.lv = lv; a.off = true; }
    const main = hit.filter(a => !a.pk);
    (pts.get(lv) || pts.set(lv, []).get(lv)).push(Math.log(median((main.length ? main : hit).map(a => a.tough))));
  });
  // 2) 실제 체력 → 레벨 어림표: 공식 굴들의 (레벨, 실제 체력)을 레벨 순으로 놓고, 체력이 거꾸로 줄어드는 곳은 평균으로 눌러 한쪽으로만 늘게 함
  const blocks = [];
  for (const [lv, ys] of [...pts].sort((a, b) => a[0] - b[0])) {
    blocks.push({ lv, y: ys.reduce((s, v) => s + v, 0) / ys.length, w: ys.length });
    while (blocks.length > 1 && blocks[blocks.length - 2].y >= blocks[blocks.length - 1].y) {
      const b = blocks.pop(), a = blocks[blocks.length - 1];
      a.y = (a.y * a.w + b.y * b.w) / (a.w + b.w); a.w += b.w;          // 레벨은 낮은 쪽: 그 체력이면 그 레벨부터 들어감
    }
  }
  HUNT.knots = blocks.map(b => [b.lv, b.y]);
  // 공식 레벨이 가장 높은 굴(흉가 90)보다 센 곳은 위쪽 공식 굴들(45~90)의 평균 기울기로 늘여 셈.
  // 맨 끝 두 점(80·90)만 쓰면 체력 차이가 작아 기울기가 지나치게 가팔라짐
  const up = HUNT.knots.slice(Math.floor(HUNT.knots.length / 2));
  if (up.length >= 2) {
    const my = up.reduce((s, k) => s + k[1], 0) / up.length, ml = up.reduce((s, k) => s + k[0], 0) / up.length;
    const sxy = up.reduce((s, k) => s + (k[1] - my) * (k[0] - ml), 0), sxx = up.reduce((s, k) => s + (k[1] - my) ** 2, 0);
    HUNT.slope = sxx > 0 && sxy > 0 ? sxy / sxx : 0;              // 실제 체력이 e배 늘 때 오르는 레벨
  }
  for (const a of areas) {
    if (a.off) continue;
    const lv = Math.round(lvOfTough(Math.log(a.tough)));
    a.lv = Math.max(1, lv);
    a.over = lv > LV_TOP;
  }
  // 마을 맵: 국내성에 나오는 몬스터(다람쥐·토끼…)가 다 나오는 곳 (고구려졸본성·부여송원성·고구려신성…). 마을 사냥터 목록에서 뺌
  const home = areas.find(a => a.n === '국내성'), homeIds = home ? home.reg : [];
  for (const a of areas) a.town = homeIds.length > 0 && homeIds.every(id => a.reg.includes(id));
  HUNT.areas = areas;
}
// 마을 사냥터 ("졸본성 사냥터 추천"): 그 마을 이름이 붙은 굴 (졸본사슴굴·졸본성흉가…). 국내성은 "고구려…" 굴도 (고구려자호굴·고구려여우굴)
const HUNT_TOWN_MORE = { 국내: ['고구려'] };
const huntTownPre = say => { const stem = say.slice(0, -1); return [stem, ...(HUNT_TOWN_MORE[stem] || [])]; };
const huntInTown = (a, pre) => !a.town && pre.some(p => a.n.startsWith(p));
// 맵이 마을이면 말하는 이름("고구려졸본성" → 졸본성), 아니면 ''. "…성"이고 그 이름이 붙은 굴이 있어야 마을로 봄
const huntTownOf = e => {
  if (!e || e.type !== 'map') return '';
  const say = townSay(e.name);
  if (!/^\S{2,}성$/.test(say)) return '';
  const pre = huntTownPre(say);
  return HUNT.areas.some(a => !a.pk && huntInTown(a, pre)) ? say : '';
};
function interp(k, x, i0, i1) {             // 꺾은선 k 위에서 x(i0 쪽 값) → i1 쪽 값. 양 끝 밖은 끝 마디의 기울기로 늘여 셈
  if (!k.length) return 0;
  if (k.length === 1) return k[0][i1];
  let i = 0;
  if (x >= k[k.length - 1][i0]) i = k.length - 2;
  else while (i < k.length - 2 && x > k[i + 1][i0]) i++;
  const a = k[i], b = k[i + 1];
  return a[i1] + (x - a[i0]) * (b[i1] - a[i1]) / (b[i0] - a[i0]);
}
const lastKnot = () => HUNT.knots[HUNT.knots.length - 1];
// 실제 체력(로그) → 그 굴에 알맞은 레벨
const lvOfTough = y => { const t = lastKnot(); return t && HUNT.slope && y > t[1] ? t[0] + (y - t[1]) * HUNT.slope : interp(HUNT.knots, y, 1, 0); };
// 그 레벨의 한 방 피해 (어림)
const hitAt = lv => { const t = lastKnot(); return Math.exp(t && HUNT.slope && lv > t[0] ? t[1] + (lv - t[0]) / HUNT.slope : interp(HUNT.knots, lv, 0, 1)) / HUNT_HITS; };
const rateAt = (a, lv) => a.x / (Math.max(1, a.tough / hitAt(lv)) + HUNT_WALK);
J.huntLv = a => a.over ? '99레벨 이후' : a.off ? `${a.lv}레벨` : a.lv < 10 ? '10레벨 아래' : `${a.lv}레벨쯤`;      // 10~25레벨 공식 굴은 몬스터 체력이 거의 같아서 그보다 낮은 곳은 가늠하지 않음
/* lv: 레벨(0 = 모름), scope: { b: 지역, names: [굴 이름의 일부], pk: PK 지역도 } → { pool: 범위 안 굴(레벨순), ranked: 갈 만한 곳(좋은 순), best, next: 다음에 갈 곳 } */
J.huntPick = (lv, scope, nation) => {
  scope = scope || {};
  let pool = HUNT.areas.filter(a => (scope.pk || !a.pk) && (!scope.b || a.b === scope.b) && (!scope.names || scope.names.some(n => a.n.includes(n)))
    && (!scope.pre || huntInTown(a, scope.pre)) && (!scope.mob || a.reg.includes(scope.mob) || a.boss.includes(scope.mob)));
  const same = new Map();                   // 나라마다 있는 같은 굴(몬스터가 같음)은 하나로: 내 나라 것 → 이름이 짧은 것
  for (const a of pool) (same.get(a.key) || same.set(a.key, []).get(a.key)).push(a);
  const tailOf = ns => { let s = ns[0]; for (const n of ns) while (s && !n.endsWith(s)) s = s.slice(1); return s; };
  pool = [...same.values()].map(g => {
    const mine = a => !!nation && a.n.includes(nation);
    g.sort((p, q) => (mine(q) - mine(p)) || p.n.length - q.n.length || (p.n < q.n ? -1 : 1));
    const tail = g.length >= 3 ? tailOf(g.map(a => a.n.replace(/^pk/i, ''))) : '';      // 마을마다 있는 굴은 "사슴굴"처럼 묶은 이름으로
    return Object.assign({}, g[0], { label: tail.length >= 2 ? tail : g[0].disp, alt: g.slice(1).map(a => a.n), rate: 0 });
  }).sort((p, q) => (p.over - q.over) || p.lv - q.lv || q.x - p.x);
  if (!lv) return { pool, ranked: [], best: null, next: pool[0] || null };
  const L = Math.min(lv, LV_TOP);
  const ranked = pool.filter(a => !a.over && a.lv <= L).map(a => [a, rateAt(a, L)]).sort((p, q) => q[1] - p[1]);
  for (const [a, r] of ranked) a.rate = r / ranked[0][1];
  return { pool, ranked: ranked.map(p => p[0]), best: ranked.length ? ranked[0][0] : null, next: pool.find(a => a.over || a.lv > L) || null };
};

/* ---------- 99 이후: 체력·마력으로 고르는 사냥터 ----------
   99레벨부터는 레벨 대신 영혼사에서 체력·마력을 올린다. 그래서 "적정 체력·마력" = 직업 기본 기술(전사 건곤대나이·도적 필살검무·
   주술사 헬파이어) 한 번에 그 굴의 일반 몬스터를 모두 잡는(원킬) 체력·마력. 기술 이름을 말하면 그 기술로 ("초혼비무로는?").
   피해는 도감 대미지 계산기로 미리 재 둔 표(data/hunt99.json, tools/huntcalc.mjs)로 셈한다: 방어 0 에서의 피해 곡선 × 방어별 배율.
   캐릭터는 계산기 기본값(힘 80·민첩 40·지력 20, 장비·버프·저주 없음, 체력·마력 가득)이고 치명타는 뺀다. 몬스터가 때리는 피해는 셈하지 않는다. */
const H99 = J.h99 = { ok: false, T: null, byId: new Map(), byName: new Map() };
const JOB_TIER = { 검객: '전사', 검제: '전사', 검황: '전사', 검성: '전사', 자객: '도적', 진검: '도적', 귀검: '도적', 태성: '도적', 술사: '주술사', 현사: '주술사', 현인: '주술사', 현자: '주술사', 도인: '도사', 명인: '도사', 진인: '도사', 진선: '도사' };
const JOB_RE = new RegExp(`(전사|도적|주술사|도사|${Object.keys(JOB_TIER).join('|')})`);
const JOBS3 = ['전사', '도적', '주술사'];
function build99(T) {
  if (!T || !Array.isArray(T.skills) || !Array.isArray(T.mg) || !Array.isArray(T.ar) || !T.def) return;
  H99.T = T;
  for (const k of T.skills) H99.byId.set(k.id, k);
  for (const k of T.skills) { k.G = (k.same ? (H99.byId.get(k.same) || k) : k).g; if (k.G) H99.byName.set(k.n, k); }
  H99.ok = JOBS3.every(j => H99.byId.has(T.def[j]));
}
function lerpLog(xs, ys, x) {               // 로그-로그 꺾은선 (끝 밖은 끝 마디로 늘여 셈)
  const n = xs.length;
  let i;
  if (x <= xs[0]) i = 0; else if (x >= xs[n - 1]) i = n - 2;
  else { let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; } i = lo; }
  const a = Math.log(Math.max(1, ys[i])), b = Math.log(Math.max(1, ys[i + 1]));
  return Math.exp(a + (b - a) * Math.log(Math.max(1, x) / xs[i]) / Math.log(xs[i + 1] / xs[i]));
}
function arAt(k, ac) {                      // 방어 배율 (방어 0 = 1)
  const t = H99.T.ar[k.ar], xs = H99.T.acs, n = xs.length;
  if (ac <= xs[0]) return t[0];
  if (ac >= xs[n - 1]) return t[n - 1];
  let i = 0; while (xs[i + 1] < ac) i++;
  return t[i] + (t[i + 1] - t[i]) * (ac - xs[i]) / (xs[i + 1] - xs[i]);
}
// 기술 k 한 번의 피해 (체력 hp·마력 mp 가득, 방어 ac 인 몬스터)
const dmg99 = J.dmg99 = (k, hp, mp, ac) => {
  const T = H99.T, mv = k.main === 'hp' ? hp : mp;
  let v;
  if (!k.sec) v = lerpLog(T.mg, k.G, mv);
  else {
    const SG = T.sg, sv = Math.max(0, k.sec === 'hp' ? hp : mp);
    let j = 0; while (j < SG.length - 2 && SG[j + 1] <= sv) j++;
    const f = Math.min(1, j === 0 ? sv / SG[1] : Math.log(sv / SG[j]) / Math.log(SG[j + 1] / SG[j]));
    v = lerpLog(T.mg, k.G[j], mv) * (1 - f) + lerpLog(T.mg, k.G[j + 1], mv) * f;
  }
  return Math.floor(v * arAt(k, ac || 0));
};
const immune99 = m => (m.tg || []).includes('피해면역');
const sec99 = (k, h) => !k.sec ? 0 : k.sec === 'mp' ? (h.mp || H99.T.base.mp) : (h.hp || H99.T.base.hp);      // 함께 쓰는 능력치: 모르면 계산기 기본값
const needMemo = new Map();
// 몬스터 m 을 기술 k 한 번에 잡는 데 드는 주 능력치(체력 또는 마력). 함께 쓰는 능력치는 sec. 못 잡으면 Infinity
const need99 = J.need99 = (k, m, sec) => {
  if (!m || immune99(m)) return Infinity;
  const key = `${k.id}|${k.sec ? sec : ''}|${m.id}`;
  if (needMemo.has(key)) return needMemo.get(key);
  const at = v => k.main === 'hp' ? dmg99(k, v, sec, m.ac) : dmg99(k, sec, v, m.ac);
  const top = H99.T.mg[H99.T.mg.length - 1];
  let r = Infinity;
  if (at(top) >= m.hp) { let lo = 0, hi = top; while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (at(mid) >= m.hp) hi = mid; else lo = mid; } r = hi; }
  needMemo.set(key, r);
  return r;
};
J.stat99 = k => k.main === 'hp' ? '체력' : '마력';
J.need99Round = v => v === Infinity ? v : v < 1e5 ? Math.ceil(v / 1e3) * 1e3 : v < 1e8 ? Math.ceil(v / 1e4) * 1e4 : Math.ceil(v / 1e6) * 1e6;
// 굴 a 를 지금 능력치로 몇 번에 잡나 (일반 몬스터 가운데 가장 오래 걸리는 것)
J.hits99 = (k, a, h) => {
  let n = 0;
  for (const id of a.reg) { const m = D.mobs.get(id); if (!m || immune99(m)) continue; n = Math.max(n, Math.ceil(m.hp / Math.max(1, dmg99(k, h.hp || H99.T.base.hp, h.mp || H99.T.base.mp, m.ac)))); }
  return n;
};
// 직업에 쓸 기술: 말한 기술이 그 직업 것이면 그것, 아니면 기본 기술 (도사는 체력·마력으로 피해가 늘지 않아 없음)
const skill99 = (job, said) => said && (!job || said.cls === job) ? said : H99.T.def[job] ? H99.byId.get(H99.T.def[job]) : null;
/* h: { job, k(기술), hp, mp } → { pool: 굴(적정 낮은 순, need = { 직업: 주 능력치 }), ranked: 한 번에 잡는 굴(경험치 많은 순), best, next: 조금 더 올리면 갈 곳, stat, ks } */
J.huntPick99 = (h, scope, nation) => {
  // 굴 자료는 복사해서 씀: 적정 값을 원래 굴에 적으면 앞서 본 카드(다른 직업·레벨 카드)로 돌아갔을 때 숫자가 바뀜
  const pool = J.huntPick(0, scope, nation).pool.filter(a => !a.town).map(a => Object.assign({}, a));
  // 직업을 모르면 말한 능력치로 짐작: 체력만 → 전사·도적, 마력만 → 주술사
  const js = h.hp && !h.mp ? ['전사', '도적'] : h.mp && !h.hp ? ['주술사'] : JOBS3;
  const ks = h.k ? [h.k] : js.map(j => H99.byId.get(H99.T.def[j]));
  for (const a of pool) {
    a.need = {};
    for (const k of ks) {
      const sec = sec99(k, h);
      let n = 0;
      for (const id of a.reg) { const m = D.mobs.get(id); if (!m || immune99(m)) continue; n = Math.max(n, need99(k, m, sec)); }
      a.need[k.cls] = n || Infinity;
    }
  }
  const k0 = ks[0], nd = a => a.need[k0.cls], stat = h.k ? (k0.main === 'hp' ? h.hp : h.mp) || 0 : 0;
  pool.sort((p, q) => nd(p) - nd(q) || q.x - p.x);
  if (!stat) return { pool, ranked: [], best: null, next: pool[0] || null, stat, ks };
  const ranked = pool.filter(a => nd(a) <= stat).sort((p, q) => q.x - p.x || nd(q) - nd(p));
  const best = ranked[0] || null;
  for (const a of ranked) a.rate = a.x / best.x;
  const next = pool.filter(a => nd(a) > stat && nd(a) < Infinity && (!best || a.x > best.x)).sort((p, q) => nd(p) - nd(q))[0] || null;
  return { pool, ranked, best, next, stat, ks };
};
// "체력 50만", "50만 체력", "체 52만 3천", "마력 1.5억", "마나 20만", "체마 50만 10만", "체력이 1,234,567" (만을 빼고 "체력 50" 이라 하면 50만)
const NUM99 = '(\\d+(?:\\.\\d+)?\\s*(?:억|천만|만|천)?(?:\\s*\\d+(?:\\.\\d+)?\\s*(?:천만|만|천))*)';
function bigNum(s) {
  let v = 0;
  for (const m of String(s).matchAll(/(\d+(?:\.\d+)?)\s*(억|천만|만|천)?/g)) v += parseFloat(m[1]) * ({ 억: 1e8, 천만: 1e7, 만: 1e4, 천: 1e3 }[m[2]] || 1);
  v = Math.round(v);
  return v > 0 && v < 1000 ? v * 1e4 : v;
}
function stats99(t) {
  const s = t.replace(/(\d),(?=\d{3})/g, '$1');
  let hp = 0, mp = 0, m;
  if ((m = new RegExp(`체마\\s*${NUM99}\\s*[/,·]?\\s*${NUM99}`).exec(s))) { hp = bigNum(m[1]); mp = bigNum(m[2]); }
  if (!hp && (m = new RegExp(`(?:체력|체(?=\\s*\\d))\\s*(?:이|은|는|가|을|도)?\\s*${NUM99}`).exec(s))) hp = bigNum(m[1]);
  if (!hp && (m = new RegExp(`${NUM99}\\s*체력`).exec(s))) hp = bigNum(m[1]);
  if (!mp && (m = new RegExp(`(?:마력|마나|마(?=\\s*\\d))\\s*(?:이|은|는|가|을|도)?\\s*${NUM99}`).exec(s))) mp = bigNum(m[1]);
  if (!mp && (m = new RegExp(`${NUM99}\\s*(?:마력|마나)`).exec(s))) mp = bigNum(m[1]);
  return { hp, mp };
}
J.stats99 = t => stats99(t);          // 화면(ui.js)이 "기본 체력 52만이야"를 읽을 때도 씀
const ONE99 = /원\s*킬|한\s*방|몇\s*방|한번에|한\s*번에|적정\s*(?:체력|마력|체마|마나)|(?:체력|마력|체마)\s*적정/;
// 승급·경험치를 묻는 말 ("마력 30만이면 몇 차 승급 가능해", "체력 100만 찍으려면 얼마나 걸려"): 사냥터를 묻지 않았으면 99 말로 보지 않음
const GROW99 = /경험치|승급|올리|올려|찍으|찍을|찍어|만들|걸려|걸리|몇\s*차|비용|얼마나\s*들/;
const HUNTISH99 = /어디|사냥|잡|갈\s*만|추천|좋아|좋은|가면|가야/;
const jobIn = t => { const m = JOB_RE.exec(t); return m ? (JOB_TIER[m[1]] || m[1]) : ''; };
// 화면에서 읽은 내 캐릭터 (ui.js 가 opt.me 로 줌: { job, hp, mp }) — 체력이 그 직업 1차 승급 기준 이상이면 99 이후로 봄
function me99(opt) {
  const me = opt && opt.me;
  if (!me || !(me.hp > 0) || !me.job) return null;
  const c = ((D.JB && D.JB.classes) || []).find(x => x.n === me.job), r1 = c && c.rows[0];
  return { job: me.job, hp: me.hp, mp: me.mp || 0, big: !!r1 && me.hp >= r1.hp && (!c.mp || (me.mp || 0) >= (r1.mp || 0)) };
}

/* "63레벨 용궁 어디가 좋아?", "나 70렙인데 사냥 어디서 해", "용궁 사냥터 추천해줘", 이어서 "그럼 일본은?" "75레벨이면?" */
const HUNT_REGIONS = [['용궁', /용궁/], ['일본', /일본/], ['중국', /중국/], ['환상의섬', /환상의?\s*섬|환섬/], ['12지신의유적', /12\s*지신|십이\s*지신|지신의?\s*유적/], ['도삭산', /도삭산/], ['국내성·부여성', /국내성|부여성/]];
const HUNT_REGION_KO = { '환상의섬': '환상의 섬', '12지신의유적': '12지신의 유적' };
J.regionKo = b => HUNT_REGION_KO[b] || b;
const HUNT_CUE = /사냥|레벨\s*업|레벨\s*올리|레벨\s*올려|레벨\s*올릴|경험치\s*(작|먹|벌|올리|잘|많이)|추천|어디\s*(가|서|로|를|가서)?\s*(좋|가야|갈까|가면|가지|가는\s*게|갈만|갈\s*만|돌|잡|뛰|가)|어느\s*(굴|곳|사냥터|던전|맵)|좋은\s*(곳|데|굴|사냥터|맵)|갈\s*만한|가볼\s*만한/;
const HUNT_ASKLV = /몇\s*레벨|레벨\s*몇/;
const HUNT_NO = ['quest', 'spell', 'learn', 'recipe', 'npc', 'job', 'ach', 'event', 'drop', 'sell', 'reward', 'when', 'item'];
const HUNT_SAY = /^(어때|어떄|어떠|어떤가|어떰|어떻|괜찮|괜찬|갈만|가도|돼|되나|되냐|이면|면|이라면|라면|일때|때|그렇다면|그럼|그러면|그러면은)/;
const SINO_D = { 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 륙: 6, 칠: 7, 팔: 8, 구: 9 };
const sinoNum = s => { let n = 0, d = 0; for (const ch of s) { if (ch === '백') { n += (d || 1) * 100; d = 0; } else if (ch === '십') { n += (d || 1) * 10; d = 0; } else d = SINO_D[ch] || 0; } return n + d; };
function huntLevel(t, cue) {
  let m = /(\d{1,3})\s*(?:레벨|lv|level)/.exec(t) || /(?:레벨|lv|level)\s*(\d{1,3})(?!\s*(?:차|번|개|층|\d))/.exec(t);
  if (!m) { const s = /((?:[이삼사오육칠팔구]?백)?(?:[이삼사오육칠팔구]?십)[일이삼사오육칠팔구]?|[이삼사오육칠팔구]?백[일이삼사오육칠팔구]?)\s*레벨/.exec(t); if (s) return sinoNum(s[1]); }      // 받아쓰기가 "육십삼 레벨"로 줄 때 (십·백이 들어간 것만: "이 레벨"을 2로 읽지 않게)
  if (!m && cue) m = /(?:^|\s)(\d{1,3})\s*(?:인데|이면|이야|이고|짜리|대|부터|정도|쯤)?(?=\s|\?|$)/.exec(t);      // "나 63인데 사냥 어디서 해"
  const n = m ? +m[1] : 0;
  return n >= 1 && n <= 255 ? n : 0;
}
const huntRegionIn = t => (HUNT_REGIONS.find(([, re]) => re.test(t)) || [''])[0];
function huntQ(c, out) {
  const { t, toks, I, cands, opt, direct } = c;
  // 99 이후 말: 체력·마력 숫자, "적정·원킬·한 방", 직업 이름 + 사냥 말 ("전사 체력 50만 사냥터 추천", "문어장군굴 적정 체력")
  const st = H99.ok ? stats99(t) : { hp: 0, mp: 0 }, jobT = H99.ok ? jobIn(t) : '';
  const grow = GROW99.test(t) && !/사냥|어디서|잡/.test(t), lvAsk = /레벨|렙/.test(t) && !/체력|마력|체마|마나/.test(t);      // "문어장군굴 적정 레벨"은 레벨을 물은 것
  const one = H99.ok && ONE99.test(t) && !lvAsk && !grow && (cands.length > 0 || !!jobT || !!st.hp || !!st.mp || /사냥/.test(t) || toks.some(x => [x.k, x.k.replace(PARTICLE, '')].some(k => k.length >= 2 && !/체력|마력|체마|원킬|한방/.test(k) && HUNT.areas.some(a => !a.pk && a.n.includes(k)))));      // "흉가 원킬 체력": 굴 이름 일부
  const skE = H99.ok ? (cands.find(x => x.e.type === 'spell' && H99.byName.has(x.e.name)) || {}).e : null;
  const cue = HUNT_CUE.test(t), askLv = HUNT_ASKLV.test(t);
  // 99 카드를 보던 중이면 "도적은?", "헬파이어로는?", "60만이면?" 도 99 말
  const fol99 = H99.ok && !!(opt.ctx && opt.ctx.hunt && opt.ctx.hunt.h99), bare99 = fol99 && /\d+(?:\.\d+)?\s*(?:억|천만|만)/.test(t);
  const say99 = H99.ok && !!(((st.hp || st.mp) && !grow && (HUNTISH99.test(t) || one || !!jobT || !!skE)) || one || (jobT && cue && !grow) || (fol99 && (jobT || skE || bare99)));
  // 99 이후 표(data/hunt99.json)가 없는 판(공개 묶음): 체력·마력이나 직업으로 사냥터를 물으면 직업 이름이 칭호 카드로 빠지지 않게 하고, 그 기능이 없다고 말함
  const fol0 = !H99.ok && !!(opt.ctx && opt.ctx.hunt && opt.ctx.hunt.no99);      // 그 답을 보고 "도적은?", "체력 100만이면?"
  const no99 = !H99.ok && !GROW99.test(t) && (HUNTISH99.test(t) || cue || ONE99.test(t) || fol0) && (() => { const s0 = stats99(t); return !!(s0.hp || s0.mp || jobIn(t) || (fol0 && /\d+(?:\.\d+)?\s*(?:억|천만|만)/.test(t))); })();
  if (!say99 && (HUNT_NO.some(k => I[k]) || /착용/.test(t))) return false;
  const lv = huntLevel(t, (cue || askLv) && !st.hp && !st.mp && !no99);
  let region = huntRegionIn(t), place = null, mobE = null;
  const skip99 = new Set();
  for (const x of cands) {
    if (HUNT_REGIONS.some(([b]) => b === x.e.name)) { region = region || x.e.name; continue; }
    if (no99 && ((x.e.type === 'ach' && (JOB_RE.exec(x.e.name) || [])[0] === x.e.name) || x.e.type === 'spell')) { skip99.add(x); continue; }      // 직업 이름(칭호로 잡힘)·기술 이름
    if (H99.ok && (say99 || lv >= LV_TOP)) {
      if (x.e.type === 'ach' || (x.e.type === 'spell' && H99.byName.has(x.e.name))) { skip99.add(x); continue; }      // 직업 이름(칭호로 잡힘)·기술 이름
      if (x.e.type === 'mob' && (one || st.hp || st.mp)) { mobE = mobE || x.e; skip99.add(x); continue; }      // "문어장군 원킬 체력"
    }
    if (x.e.type !== 'area' && x.e.type !== 'map') return false;          // "적호 사냥 어디서 해": 몬스터를 물은 것
    place = place || x.e;
  }
  // 마을 하나만 말했으면 그 마을 이름이 붙은 굴에서 고름 ("졸본성 사냥터 추천"). "국내성·부여성"처럼 둘이면 지역 전체 (전과 같이)
  const pc = cands.filter(x => !skip99.has(x));      // 직업·기술·몬스터 이름은 빼고 ("전사 체력 50만 졸본성 사냥터")
  const tws = new Set(pc.map(x => huntTownOf(x.e)));
  const town = tws.size === 1 && !tws.has('') ? [...tws][0] : '', townKeys = town ? pc.map(x => x.key.k) : [];
  if (town) place = null;
  const cx = opt.ctx;
  if (!place && !town && cx && cx.e && (cx.e.type === 'area' || cx.e.type === 'map') && toks.some(x => isDemo(x.k))) place = cx.e;      // 지역 카드를 보다가 "63레벨이면 여기 괜찮아?"
  const ha = place && HUNT.areas.find(a => a.n === baseOf(place.name) || a.n === place.name);
  if (place && !ha && !HUNT_REGIONS.some(([b]) => b === place.name)) {      // 사냥터가 아닌 곳(마을)이면 그 지역 전체에서 고름
    const k = place.type === 'map' ? place.ref.k : (place.ref.maps || [])[0];
    region = region || (k != null && D.W.maps[k] ? D.W.maps[k].b : '');
    place = null;
  }
  if (ha) region = region || ha.b;
  if (!region && !place && !town && (lv || cue)) region = huntRegionNear(toks);      // "63레벨 용군 어디가 좋아" (용궁을 잘못 들음)
  const said = w => { const k = nk(w); return !k || isStop(k) || isDemo(k) || PART_ONLY.test(k) || HUNT_SAY.test(k) || isStop(k.replace(PARTICLE, '')); };
  const townWord = k => townKeys.some(tk => k.includes(tk));
  // 99 카드를 보고 이어 묻는 말: "60만이면?", "도적은?", "헬파이어로는?", "그럼 용궁은?" (보던 체력·마력·직업은 그대로)
  const H0 = cx && cx.hunt, h0 = H0 && H0.h99;
  if (h0 && !place && !mobE && !lv) {
    let { hp, mp } = st;
    const k0 = H99.byId.get(h0.kid);
    if (!hp && !mp) {
      const m = /(\d+(?:\.\d+)?\s*(?:억|천만|만)(?:\s*\d+(?:\.\d+)?\s*(?:천만|만|천))*)/.exec(t.replace(/(\d),(?=\d{3})/g, '$1'));
      if (m) { if (k0 && k0.main === 'mp') mp = bigNum(m[1]); else hp = bigNum(m[1]); }
    }
    if (hp || mp || jobT || skE || region || town) {
      // 기술 이름은 띄어 읽혀도 ("극'백호참" → "극 백호참") 통째로 지움
      const rest = t.replace(SK99_RE(), ' ').replace(/\?/g, ' ').split(' ').filter(w => w && !/\d|체력|마력|마나|체마/.test(w) && !JOB_RE.test(w) && !HUNT_REGIONS.some(([, re]) => re.test(w)) && !townWord(nk(w)));
      if (rest.every(said)) {
        const kSaid = skE ? H99.byName.get(skE.name) : null, job = jobT || (kSaid && kSaid.cls) || h0.job;
        const k = job ? skill99(job, kSaid || (job === h0.job ? k0 : null)) : null, keep = !region && !town;
        const same = job === h0.job, kHp = same || !!(k && k.main === 'hp'), kMp = same || !!(k && k.main === 'mp');      // 다른 직업으로 바꾸면 주 능력치만 이어 씀
        const mob0 = keep && h0.mob ? D.mobs.get(h0.mob) || null : null;      // 몬스터 카드였으면 그 몬스터로 이어서 ("체력 75만이면?", "도적은?")
        return hunt99Out(out, { job, k, hp: hp || (kHp ? h0.hp : 0), mp: mp || (kMp ? h0.mp : 0), src: hp || mp ? 'say' : h0.src, one: !!mob0, mob: mob0 },
          keep ? H0.region : region, keep ? H0.town : town, keep ? H0.names : null, keep ? H0.hl : '', opt, direct || (cx.age || 0) <= 90000);
      }
    }
  }
  // 사냥터 카드를 보고 나서 이어 묻는 말: 레벨이나 지역·마을만 바꿔 말함 ("그럼 일본은?", "75레벨이면?", "졸본성은?")
  if (cx && cx.hunt && (lv || region || town) && !place) {
    const rest = t.replace(/\?/g, ' ').split(' ').filter(w => w && !/\d|레벨|lv/.test(w) && !HUNT_REGIONS.some(([, re]) => re.test(w)) && !townWord(nk(w)));
    if (rest.every(said)) {
      const h = cx.hunt, keep = lv && !region && !town;            // 레벨만 바꿨으면 보던 지역·굴·마을은 그대로
      return huntOut(out, lv || (askLv ? 0 : h.lv), keep ? h.region : region, keep ? h.hl : '', keep ? h.names : null, opt, direct || (cx.age || 0) <= 90000, keep ? h.town : town);
    }
  }
  // 이름의 일부로 말한 굴: "흉가 몇 레벨부터야", "63레벨인데 자호굴 갈만해?" (마을마다 있는 굴 전부, 마을을 말했으면 그 마을 것)
  let fam = '';
  if (!place && (!region || town)) {
    for (const x of toks) {
      const k = x.k.replace(PARTICLE, '').length >= 2 ? x.k.replace(PARTICLE, '') : x.k;
      if (k.length < 2 || /레벨|사냥|추천|경험치/.test(k) || isStop(k) || isStop(x.k) || isDemo(x.k) || townWord(x.k)) continue;
      if (HUNT.areas.some(a => !a.pk && a.n.includes(k))) { fam = k; break; }
    }
    if (fam) {                  // 같은 이름이 붙은 다른 지역의 굴(흉가 → 백호지하흉가)은 빼고, 그 이름이 가장 많이 나오는 지역의 것만
      const cnt = new Map();
      for (const a of HUNT.areas) if (!a.pk && a.n.includes(fam)) cnt.set(a.b, (cnt.get(a.b) || 0) + 1);
      region = [...cnt].sort((p, q) => q[1] - p[1])[0][0];
    }
  }
  // 99 이후: 체력·마력으로 고름. 말로 하지 않았으면 화면에서 읽은 내 체력·마력(그 직업 1차 승급 기준 이상일 때만)
  const meS = H99.ok ? me99(opt) : null;
  if (H99.ok && (say99 || (lv >= LV_TOP && !!(meS || jobT)) || (!lv && !askLv && cue && !fam && !!meS && meS.big))) {
    const kSaid = skE ? H99.byName.get(skE.name) : null;
    let job = jobT || (kSaid ? kSaid.cls : ''), hp = st.hp, mp = st.mp, src = hp || mp ? 'say' : '';
    if (meS && (!job || job === meS.job)) { job = job || meS.job; if (!src) src = 'screen'; hp = hp || meS.hp; mp = mp || meS.mp; }
    const k = job ? skill99(job, kSaid) : null;
    return hunt99Out(out, { job, k, hp, mp, src, one, mob: mobE ? mobE.ref : null }, mobE ? '' : region, town, fam ? [fam] : null, ha ? ha.n : '', opt, direct || say99 || cue);
  }
  const plainAsk = !(I.mob || I.get || I.where || I.how);
  let ok;
  if (lv) ok = cue || ((region || ha || fam || town) && plainAsk);
  else ok = (askLv && (region || ha || fam || town)) || (cue && !place && !fam && (region || town || /사냥|추천|레벨\s*업|레벨\s*올/.test(t)));
  if (!ok && !no99) return false;
  const accept = direct || ((cue || askLv) && (lv > 0 || !!(region || ha || fam || town))) || (lv > 0 && !!(region || ha || fam || town) && !!I.ask) || no99;
  if (no99 && !lv) out.no99 = true;
  const done = huntOut(out, lv, region, ha ? ha.n : '', fam ? [fam] : null, opt, accept, town);
  if (out.no99 && out.hunt) out.hunt.no99 = true;
  return done;
}
let sk99re = null;
const SK99_RE = () => sk99re || (sk99re = new RegExp('(?:' + [...H99.byName.keys()].sort((x, y) => y.length - x.length).map(n => [...n.replace(/'/g, '')].map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join("[\\s']*")).join('|') + ')(?:으로는|으로|로는|로|으론|론|은|는|이|가|을|를|도|이면|면)?', 'g'));
function hunt99Out(out, h, region, town, names, hl, opt, accept) {
  out.kind = 'hunt'; out.lv = 0; out.town = town || ''; out.region = out.town ? '' : region || ''; out.hl = hl || ''; out.names = names || null;
  out.h99 = h;
  out.pick = J.huntPick99(h, { b: out.region, names: out.names, pre: out.town ? huntTownPre(out.town) : null, mob: h.mob ? h.mob.id : 0 }, opt.nation);
  out.hunt = { lv: 0, region: out.region, hl: out.hl, names: out.names, town: out.town, h99: { job: h.job, kid: h.k ? h.k.id : 0, hp: h.hp, mp: h.mp, src: h.src, mob: h.mob ? h.mob.id : 0 } };
  out.accept = !!accept; out.score = 100;
  return true;
}
function huntOut(out, lv, region, hl, names, opt, accept, town) {
  out.kind = 'hunt'; out.lv = lv; out.town = town || ''; out.region = out.town ? '' : region || ''; out.hl = hl || ''; out.names = names || null;
  out.pick = J.huntPick(lv, { b: out.region, names: out.names, pre: out.town ? huntTownPre(out.town) : null }, opt.nation);
  if ((out.names || out.town) && lv) out.wide = J.huntPick(lv, {}, opt.nation);      // 이름·마을로 물은 굴보다 나은 곳이 있는지
  out.hunt = { lv, region: out.region, hl: out.hl, names: out.names, town: out.town };
  out.accept = !!accept; out.score = 100;
  return true;
}
J.huntName = a => a ? (a.label || a.disp || a.n) : '';
J.huntXp = (a, lv, join) => {            // 한 마리 경험치 (게임에서 받는 값 = 도감 값 × 배율)
  const m = lv >= LV_TOP ? J.XMUL.hi : J.XMUL.lo, lo = J.kn(a.xr[0] * m), hi = J.kn(a.xr[1] * m);
  return lo === hi ? lo : lo + (join || '~') + hi;
};
/* "63레벨이면 용궁에서는 문어장군굴이 가장 좋아요. 한 마리에 경험치 105만에서 114만쯤 줘요. 그다음은 해마장군의굴이에요." */
/* "체력 50만 전사면 용궁에서 건곤대나이로 한 번에 잡는 곳 가운데 문어장군굴이 가장 좋아요. …체력 62만부터는 해마장군의굴도 한 번에 잡아요." */
// 99 카드·말에 쓰는 짧은 경험치: 249만9000 → 250만 ("쯤"으로 말하니 만 단위로 반올림)
J.huntXpS = (a, lv, join) => J.huntXp(a, lv, join).replace(/(\d+)만(\d{1,4})(?!\d)/g, (_, m, r) => Math.round(+m + +r / 1e4) + '만');
function huntSay99(r) {
  const h = r.h99, p = r.pick, nm = J.huntName, k = h.k;
  const ns = v => J.kn(J.need99Round(v));
  const where = r.town ? `${r.town} 사냥터에서 ` : r.names ? `${r.names[0]}에서 ` : r.region ? J.regionKo(r.region) + '에서 ' : '';
  const ro = kk => josa(kk.n, '으로/로');
  if (h.job === '도사') return '도사 공격 기술은 체력·마력이 늘어도 피해가 거의 늘지 않아서(지진 기본 피해 800) 체력·마력으로는 사냥터를 고르기 어려워요. 레벨로 물어보면 레벨에 맞는 곳을 골라 드려요.';
  const each = (v, kk) => v === Infinity ? `${josa(kk.cls, '은/는')} ${ro(kk)} 한 번에 못 잡고` : `${josa(kk.cls, '은/는')} ${ro(kk)} ${J.stat99(kk)} ${ns(v)}`;
  const list = vs => { const s = p.ks.map((kk, i) => each(vs[i], kk)); const last = s.pop(); return (s.length ? s.join(', ') + ', ' : '') + (/못 잡고$/.test(last) ? last.replace(/고$/, '아요') : josa(last, '이/가') + ' 있어야 해요'); };
  const cur = kk => { const v = kk.main === 'hp' ? h.hp : h.mp; return v ? `${h.src === 'screen' ? '지금 ' : ''}${J.stat99(kk)} ${J.kn(v)}` : ''; };
  const hitsSay = n => n <= 1 ? '한 번에 잡아요' : n > 9 ? '한 번에 잡기 어려워요' : `${n}번에 잡아요`;
  // 몬스터 하나: "문어장군 원킬 체력"
  if (h.mob) {
    const m = h.mob;
    if (immune99(m)) return `${josa(m.n, '은/는')} 피해를 받지 않는 몬스터예요.`;
    if (!k) return `${josa(m.n, '을/를')} 한 번에 잡으려면 ${list(p.ks.map(kk => need99(kk, m, sec99(kk, h))))}.`;
    const v = need99(k, m, sec99(k, h)), c = cur(k);
    if (v === Infinity) return `${josa(m.n, '은/는')} ${ro(k)} 한 번에 잡을 수 없어요.`;
    const n = c ? Math.ceil(m.hp / Math.max(1, dmg99(k, h.hp || H99.T.base.hp, h.mp || H99.T.base.mp, m.ac))) : 0;
    return `${josa(m.n, '을/를')} ${ro(k)} 한 번에 잡으려면 ${J.stat99(k)} ${josa(ns(v), '이/가')} 있어야 해요.${c ? ` ${c}이면 ${hitsSay(n)}.` : ''}`;
  }
  // 굴 하나: "문어장군굴 적정 체력"
  const hl = r.hl && p.pool.find(a => a.n === r.hl || (a.alt || []).includes(r.hl));
  if (hl) {
    if (!k) return `${josa(nm(hl), '은/는')} 일반 몬스터를 한 번에 모두 잡으려면 ${list(p.ks.map(kk => hl.need[kk.cls]))}.`;
    const v = hl.need[k.cls], c = cur(k);
    if (v === Infinity) return `${josa(nm(hl), '은/는')} ${ro(k)} 한 번에 잡을 수 없는 몬스터가 있어요.`;
    return `${nm(hl)} 일반 몬스터를 ${ro(k)} 한 번에 모두 잡으려면 ${J.stat99(k)} ${josa(ns(v), '이/가')} 있어야 해요.${c ? ` ${c}이면 ${hitsSay(J.hits99(k, hl, h))}.` : ''}`;
  }
  // 이름으로 물은 굴 묶음: "흉가 원킬 체력" (마을마다 있는 흉가 → 곳마다 조금씩 다름)
  if (h.one && r.names && p.pool.length) {
    const rng = kk => { const vs = p.pool.map(a => a.need[kk.cls]).filter(v => v < Infinity); if (!vs.length) return ''; const lo = J.need99Round(Math.min(...vs)), hi = J.need99Round(Math.max(...vs)); return lo === hi ? J.kn(lo) : `${J.kn(lo)}에서 ${J.kn(hi)}`; };
    const fam = r.names[0];
    if (!k) { const s = p.ks.filter(kk => rng(kk)).map(kk => `${josa(kk.cls, '은/는')} ${ro(kk)} ${J.stat99(kk)} ${rng(kk)}`); return s.length ? `${fam} 일반 몬스터를 한 번에 모두 잡으려면 ${s.join(', ')}이 있어야 해요.` : `${josa(fam, '은/는')} 기술 한 번에 잡을 수 없어요.`; }
    const g = rng(k);
    return g ? `${fam} 일반 몬스터를 ${ro(k)} 한 번에 모두 잡으려면 ${J.stat99(k)} ${g}이 있어야 해요.${/에서/.test(g) ? ' 곳마다 조금씩 달라요.' : ''}` : `${josa(fam, '은/는')} ${ro(k)} 한 번에 잡을 수 없어요.`;
  }
  if (!k && (h.hp || h.mp)) {          // 직업을 모름: 말한 능력치로 직업마다 가장 좋은 곳 (체력만 → 전사·도적, 마력만 → 주술사)
    const said = [h.hp && `체력 ${J.kn(h.hp)}`, h.mp && `마력 ${J.kn(h.mp)}`].filter(Boolean).join(', ');
    const per = p.ks.map(kk => { const v = kk.main === 'hp' ? h.hp : h.mp; if (!v) return ''; const b = p.pool.filter(a => a.need[kk.cls] <= v).sort((x, y) => y.x - x.x)[0]; return b ? `${josa(kk.cls, '은/는')} ${ro(kk)} ${nm(b)}` : ''; }).filter(Boolean);
    return `${josa(said, '이면/면')} ${where}${per.length ? `${josa(per.join(', '), '이/가')} 가장 좋아요.` : '한 번에 잡히는 사냥터가 아직 없어요.'} 직업을 같이 말해 주면 그 직업 기술로 더 자세히 골라 드려요.`;
  }
  if (!k) return h.hp || h.mp
    ? ''
    : `99레벨부터는 체력·마력으로 사냥터를 골라요. ${where}적정 체력·마력을 낮은 곳부터 보여 드려요. 직업과 체력을 같이 말해 주면 가장 좋은 곳을 골라 드려요.`;
  const statW = J.stat99(k), nd = a => a.need[k.cls];
  if (!p.stat) {            // 체력·마력을 모름: 승급 기준 체력·마력마다 가장 좋은 곳
    const c = ((D.JB && D.JB.classes) || []).find(x => x.n === h.job);
    const steps = c ? c.rows.map(rw => k.main === 'hp' ? rw.hp : rw.mp).filter(v => v > 0) : [];
    const at = v => p.pool.filter(a => nd(a) <= v).sort((x, y) => y.x - x.x)[0];
    const said = steps.map(v => [v, at(v)]).filter(([, a], i, all) => a && !(i > 0 && all[i - 1][1] === a)).map(([v, a]) => `${statW} ${J.kn(v)}이면 ${nm(a)}`);
    return `${where}${h.job} ${ro(k)} 한 번에 잡는 적정 ${statW}을 낮은 곳부터 보여 드려요.${said.length ? ` 승급 기준으로 보면 ${josa(said.join(', '), '이/가')} 가장 좋아요.` : ''} 지금 ${statW}을 말해 주면 가장 좋은 곳을 골라 드려요.`;
  }
  const who = h.src === 'screen' ? `지금 ${statW} ${J.kn(p.stat)}이면` : `${statW} ${J.kn(p.stat)} ${josa(h.job, '이면/면')}`;
  const b = p.best;
  if (!b) {
    const f = p.pool.find(a => nd(a) < Infinity);
    return `${who} ${where}${ro(k)} 한 번에 잡히는 사냥터가 아직 없어요.${f ? ` 가장 쉬운 곳은 ${josa(nm(f), '이고/고')} ${statW} ${ns(nd(f))}부터예요.` : ''}`;
  }
  let s = `${who} ${where}${ro(k)} 한 번에 잡는 곳 가운데 ${josa(nm(b), '이/가')} 가장 좋아요. 한 마리에 경험치 ${J.huntXpS(b, LV_TOP, '에서 ')}쯤 줘요.`;
  if (p.next) s += ` ${statW} ${ns(nd(p.next))}부터는 ${nm(p.next)}도 한 번에 잡아요.`;
  return s;
}
function huntSay(r) {
  if (r.h99) return huntSay99(r);
  const p = r.pick, nm = J.huntName, L = Math.min(r.lv, LV_TOP);
  const town = r.town, fam = r.names && r.names[0] && (town ? `${town} ${r.names[0]}` : r.names[0]);      // "졸본성 인형굴"
  const where = fam ? josa(fam, '은/는') + ' ' : town ? `${town} 사냥터 가운데 ` : r.region ? J.regionKo(r.region) + '에서는 ' : '';
  const hl = r.hl && p.pool.find(a => a.n === r.hl || (a.alt || []).includes(r.hl));
  const lvIs = a => josa(J.huntLv(a), '이에요/예요');
  const offNote = a => a.off ? ' 공식 입장 레벨이에요.' : '';
  if (!r.lv) {
    if (r.no99) return '체력·마력으로 사냥터를 고르는 기능은 이 프로그램에 들어 있지 않아요. ' + huntSay({ ...r, no99: false });
    if (hl) return `${josa(nm(hl), '은/는')} ${J.huntLv(hl)} 사냥터예요.${offNote(hl)} 레벨을 같이 말해 주면 갈 만한지와 더 좋은 곳을 알려 드려요.`;
    if (fam && p.pool.length) {
      const lo = p.pool[0], hi = p.pool[p.pool.length - 1];
      if (J.huntLv(lo) === J.huntLv(hi)) return `${josa(fam, '은/는')} ${J.huntLv(lo)} 사냥터예요.${offNote(lo)}`;
      return `${josa(fam, '은/는')} 곳에 따라 달라요. ${p.pool.slice(0, 3).map(a => `${nm(a)} ${J.huntLv(a)}`).join(', ')}${p.pool.length > 3 ? ' 등' : ''}이에요.`;
    }
    if (town && !fam) {          // "졸본성 사냥터 추천": 그 마을 굴을 낮은 레벨부터 (첫 셋은 초보 사냥터라 범위로 말함)
      if (!p.pool.length) return `${town} 사냥터 정보를 찾지 못했어요.`;
      if (p.pool.length === 1) return `${town} 사냥터는 ${nm(p.pool[0])} 한 곳이에요. ${lvIs(p.pool[0])}.`;
      const lo = p.pool.find(a => a.lv >= 10) || p.pool[0], hi = p.pool[p.pool.length - 1];
      return `${town} 사냥터 ${p.pool.length}곳을 낮은 레벨부터 보여 드려요. ${lo === hi ? `${nm(lo)}, ${lvIs(lo)}.` : `${nm(lo)} ${J.huntLv(lo)}부터 ${nm(hi)} ${J.huntLv(hi)}까지 있어요.`} 레벨을 같이 말해 주면 가장 좋은 곳을 골라 드려요.`;
    }
    if (!r.region || !p.pool.length) return '몇 레벨인지 같이 말해 주면 그 레벨에서 가장 좋은 사냥터를 골라 드려요. 예를 들어 "63레벨 사냥터 어디가 좋아?" 하고 물어보세요.';
    return `${J.regionKo(r.region)} 사냥터를 낮은 레벨부터 보여 드려요. ${p.pool.slice(0, 3).map(a => `${nm(a)} ${J.huntLv(a)}`).join(', ')}. 레벨을 같이 말해 주면 가장 좋은 곳을 골라 드려요.`;
  }
  const lvs = r.lv > LV_TOP ? '99레벨이 넘으면' : `${r.lv}레벨이면`;
  if (!p.best) {
    if (!p.next) return `${where}사냥터 정보를 찾지 못했어요.`;
    if (fam) return `${lvs} ${josa(fam, '은/는')} 아직 일러요. ${p.pool.length === 1 || J.huntLv(p.next) === J.huntLv(p.pool[p.pool.length - 1]) ? lvIs(p.next) : '가장 낮은 곳이 ' + lvIs(p.next)}.`;
    return `${lvs} ${where}아직 들어갈 만한 굴이 없어요. 가장 낮은 곳은 ${nm(p.next)}, ${lvIs(p.next)}.`;
  }
  const b = p.best, regOf = a => a.b !== '기타' ? J.regionKo(a.b) + '의 ' : '', bWhere = r.region || town ? '' : regOf(b);
  const xpSay = a => ` 한 마리에 경험치 ${J.huntXp(a, r.lv, '에서 ')}쯤 줘요.`;
  if (fam) {                     // 이름으로 물은 굴 안에서 고르고, 다른 곳이 훨씬 낫다면 그것도 알려 줌
    let s = `${lvs} ${josa(fam, '은/는')} 들어갈 만해요.${p.pool.length > 1 && nm(b) !== fam ? ` 그중에서는 ${josa(nm(b), '이/가')} 가장 좋아요.` : ''}${xpSay(b)}`;
    const o = r.wide && r.wide.best;
    if (o && !p.pool.some(a => a.key === o.key)) s += ` 다만 ${r.lv}레벨이면 ${regOf(o)}${josa(nm(o), '이/가')} 더 좋아요.`;
    return s;
  }
  const whereIn = r.region ? J.regionKo(r.region) + '에서 ' : '';
  let s = hl && hl.n !== b.n
    ? `${lvs} ${josa(nm(hl), '은/는')} ${hl.over || hl.lv > L ? '아직 일러요' : '들어갈 만해요'}. ${lvIs(hl)}. 그래도 ${whereIn}가장 좋은 곳은 ${bWhere}${josa(nm(b), '이에요/예요')}.`
    : `${lvs} ${where}${bWhere}${josa(nm(b), '이/가')} 가장 좋아요.`;
  s += xpSay(b);
  const second = p.ranked.find(a => a !== b && !(hl && a.n === hl.n));
  if (second) s += ` 그다음은 ${josa(nm(second), '이에요/예요')}.`;
  if (r.lv >= LV_TOP && H99.ok) s += ' 99레벨부터는 체력·마력으로 고르는 게 더 맞아요. "전사 체력 50만 사냥터 추천"처럼 물어보세요.';
  const o = town && r.wide && r.wide.best;            // 마을로 물었으면, 다른 곳이 더 낫다면 그것도
  if (o && !p.pool.some(a => a.key === o.key)) s += ` 다만 ${r.lv}레벨이면 ${regOf(o)}${josa(nm(o), '이/가')} 더 좋아요.`;
  return s;
}

/* ---------- 필요 경험치: 영혼사에서 체력·마력·힘·민첩·지력을 올리는 데 드는 경험치 ----------
   힘·민첩·지력: 공식 공지 2026-11-17 "영혼사 능력치 구매 — 능력치 1당 필요 경험치" (300까지, 300까지의 총량은 바뀌기 전과 같음).
   체력: 바람의나라 클래식 공식 체력 변환표(체력 50당 경험치)를 1당으로 바꾼 것. 리파인 도감의 승급 표(jobs.json = 게임 BaramExpTradeTable 로 셈한
         0부터의 누적 경험치)와 전사·도적 기준 체력 여섯 곳(6.5만·7만·20만·22만·60만·140만)에서 딱 맞는 것을 자료를 읽을 때 다시 확인하고, 맞을 때만 쓴다.
         140만 위는 리파인 승급 표에 없어 확인하지 못했다(어림으로 표시). 안 맞으면(리파인이 비용을 바꾸면) 승급 표의 점을 이은 꺾은선(어림)으로 돌아간다.
   마력: 리파인은 클래식 표와 다르다. 승급 표에서 체력 몫을 빼고 남은 마력 몫으로 직업마다 꺾은선을 만든다.
         1~3차 기준점이 모두 1당 40만 한 줄에 놓여 그 구간(도사 25만·주술사 23만까지)은 맞는 값이고, 그 위는 4차 합계뿐이라 고르게 나눈 어림이다.
   모두 기본 값(장비로 늘어난 것을 뺀 값) 기준이다. 승급 NPC 수호천녀·천성랑이 "필요한 기본 체력·마력과 현재 값"을 알려 준다(공지 11/17).
   "체력 80만에서 100만까지 경험치 얼마", "체력 100만 찍으려면 경험치 얼마나 들어"(지금 체력은 화면에서), "체력 1만 더 올리면", "힘 150에서 200까지",
   "지력 1당 경험치", "마력 30만까지"(직업마다 다름), "체력 30만인데 3차까지", 이어서 "그럼 120만까지는?" "마력은?" */
const XC_STAT = [[125, 2e7], [150, 1e8], [175, 3e8], [200, 6.9e8], [225, 1.518e9], [250, 3.1878e9], [275, 5.41926e9], [300, 8.670816e9]];
const XC_HP = [[80e4, 2e5], [100e4, 4e5], [120e4, 1e6], [150e4, 2e6], [170e4, 4e6], [200e4, 6e6], [220e4, 8e6], [250e4, 1.2e7], [300e4, 1.8e7], [350e4, 2.4e7], [400e4, 3.6e7], [450e4, 5e7], [500e4, 8e7]];
const XC_TOP = 300;              // 힘·민첩·지력 최대
const XC = J.xc = { ok: false, hp: null, hpOk: false, hpTop: 0, mp: new Map(), mpTop: new Map() };
const XC_NM = J.xcName = { hp: '체력', mp: '마력', str: '힘', dex: '민첩', int: '지력', stat: '능력치' };
const XC_SMALL = J.xcSmall = k => k === 'str' || k === 'dex' || k === 'int' || k === 'stat';
// 구간표 T = [[끝값, 1당 경험치, 어림?], …] (구간은 앞 끝값 초과 ~ 이 끝값 이하) 로 a → b 를 올리는 경험치와 구간별 내역. 표 끝 위는 마지막 1당으로 늘여 셈(어림)
function xcRun(T, a, b) {
  const parts = []; let sum = 0, lo = 0, approx = false;
  for (const [end, rate, ax] of T) {
    if (lo >= b) break;
    const s = Math.max(a, lo), e = Math.min(b, end);
    if (e > s) { parts.push({ lo, end, from: s, to: e, n: e - s, rate, cost: (e - s) * rate, ax: !!ax }); sum += (e - s) * rate; if (ax) approx = true; }
    lo = end;
  }
  if (b > lo) { const rate = T[T.length - 1][1], s = Math.max(a, lo); parts.push({ lo, end: Infinity, from: s, to: b, n: b - s, rate, cost: (b - s) * rate, ax: true }); sum += (b - s) * rate; approx = true; }
  return { sum, parts, approx, a, b };
}
// 기준점 [[값, 0부터 누적 경험치], …] 을 이은 꺾은선 → 구간표. 이웃 구간과 1당이 같으면(기준점 셋 이상이 한 줄) 맞는 값, 홀로 다른 구간은 합계를 고르게 나눈 어림
function xcLines(pts) {
  const P = [...new Map([[0, 0], ...pts])].sort((p, q) => p[0] - q[0]);
  const same = (x, y) => Math.abs(x - y) <= Math.max(1, Math.abs(y) * 1e-6);
  const seg = [];
  for (let i = 1; i < P.length; i++) if (P[i][0] > P[i - 1][0]) seg.push([P[i][0], (P[i][1] - P[i - 1][1]) / (P[i][0] - P[i - 1][0])]);
  const out = [];
  seg.forEach(([e, r], i) => {
    const ax = !((i > 0 && same(r, seg[i - 1][1])) || (i < seg.length - 1 && same(r, seg[i + 1][1])));
    const l = out[out.length - 1];
    if (l && same(l[1], r) && l[2] === ax) l[0] = e; else out.push([e, r, ax]);
  });
  return out;
}
const xcSplit = (T, x) => { const o = []; let lo = 0; for (const [e, r] of T) { if (lo < x && e > x) o.push([x, r, false], [e, r, true]); else o.push([e, r, e > x]); lo = e; } return o; };
function buildXc() {
  XC.ok = false; XC.mp.clear(); XC.mpTop.clear();
  const cs = ((D.JB && D.JB.classes) || []).filter(c => c.rows && c.rows.length);
  const fixed = cs.filter(c => !c.mp);
  if (!fixed.length) return;
  XC.hpTop = Math.max(...fixed.flatMap(c => c.rows.map(r => r.hp)));
  XC.hpOk = fixed.every(c => c.rows.every(r => Math.abs(xcRun(XC_HP, 0, r.hp).sum - r.x) <= Math.max(1, r.x * 1e-9)));
  XC.hp = XC.hpOk ? xcSplit(XC_HP, XC.hpTop) : xcLines(fixed.flatMap(c => c.rows.map(r => [r.hp, r.x])));
  for (const c of cs.filter(c => c.mp)) {
    const T = xcLines(c.rows.map(r => [r.mp, r.x - xcRun(XC.hp, 0, r.hp).sum]));
    if (!T.length || T.some(s => !(s[1] > 0))) continue;          // 마력 몫이 0 이하로 나오면 표를 못 믿음
    XC.mp.set(c.n, T); XC.mpTop.set(c.n, Math.max(...c.rows.map(r => r.mp)));
  }
  XC.ok = true;
}
J.xcTable = (k, job) => k === 'hp' ? XC.hp : k === 'mp' ? (XC.mp.get(job) || null) : XC_STAT;
J.xcRun = (k, a, b, job) => { const T = J.xcTable(k, job); return T ? xcRun(T, Math.max(0, a || 0), b) : null; };
J.xcRate = (k, v, job) => { const T = J.xcTable(k, job); if (!T) return null; for (const [e, r, ax] of T) if (e > v) return { rate: r, ax: !!ax, end: e }; return { rate: T[T.length - 1][1], ax: true, end: Infinity }; };
J.xcMpJobs = () => [...XC.mp.keys()];
J.xcExact = (k, job) => { const T = J.xcTable(k, job); if (!T) return 0; let lo = 0; for (const [e, , ax] of T) { if (ax) break; lo = e; } return lo; };      // 여기까지는 맞는 값 (위는 어림)
// 경험치를 말·카드에 쓰는 꼴: 1조 2,400억 / 272억 5,000만 / 2,000만
const xpKo = J.xpKo = v => {
  v = Math.max(0, Math.round(v));
  if (v < 1e4) return fmt(v);
  const out = [];
  for (const [u, n] of [[1e12, '조'], [1e8, '억'], [1e4, '만']]) { const q = Math.floor(v / u); v -= q * u; if (q) out.push(fmt(q) + n); }
  if (v) out.push(fmt(v));          // 86억 7,081만 6,000 (공지의 능력치 1당 값)
  return out.join(' ');
};
J.xpKoA = v => { v = Math.max(0, Math.round(v)); if (v < 1e4) return fmt(v); const p = Math.pow(10, Math.max(0, Math.floor(Math.log10(v)) - 2)); return xpKo(Math.round(v / p) * p); };      // 어림값: 앞 세 자리만
J.roughN = n => { n = Math.ceil(n); if (n < 1000) return n; const p = Math.pow(10, Math.floor(Math.log10(n)) - 1); return Math.round(n / p) * p; };      // 몇 마리: 앞 두 자리만 (28,572 → 29,000)
J.xcV = (k, v) => XC_SMALL(k) ? fmt(v) : v >= 1e4 && v % 1e4 === 0 ? fmt(v / 1e4) + '만' : J.kn(v);          // 체력 52만 · 1만 · 힘 200
// 99 이후 지금 능력치로 가장 좋은 곳 (승급·필요 경험치를 "몇 마리"로 바꿀 때). 기본 기술, 지역은 가리지 않음
const best99Memo = new Map();
J.best99 = (job, hp, mp) => {
  if (!H99.ok || !job) return null;
  const k = skill99(job, null);
  if (!k) return null;
  const key = [job, Math.round((hp || 0) / 1e3), Math.round((mp || 0) / 1e3)].join('|');
  if (best99Memo.has(key)) return best99Memo.get(key);
  const p = J.huntPick99({ job, k, hp: hp || 0, mp: mp || 0 }, {}, '');
  const b = p.best ? { a: p.best, n: J.huntName(p.best), x: p.best.x * J.XMUL.hi, k } : null;
  if (best99Memo.size > 300) best99Memo.clear();
  best99Memo.set(key, b);
  return b;
};

// 받아쓰기가 한글로 적은 수 ("백만", "팔십만", "이백")를 숫자로 (필요 경험치 말 안에서만 바꿈: 평소 말의 "이"·"사"를 건드리지 않게)
const SINO_X = { 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 }, SINO_XU = { 십: 10, 백: 100, 천: 1000 }, SINO_XB = { 만: 1e4, 억: 1e8, 조: 1e12 };
function sinoBig(s) {
  let total = 0, sec = 0, d = 0;
  for (const ch of s) {
    if (SINO_X[ch]) d = SINO_X[ch];
    else if (SINO_XU[ch]) { sec += (d || 1) * SINO_XU[ch]; d = 0; }
    else if (SINO_XB[ch]) { total += ((sec + d) || 1) * SINO_XB[ch]; sec = 0; d = 0; }
  }
  return total + sec + d;
}
const XC_TAILW = /(까지|에서|부터|으로|이면|인데|이고|이야|이에요|예요|만큼|쯤|정도|짜리|로|면|은|는|이|가|을|를|도|에|더)$/;
function xcDigits(t) {
  return t.split(' ').map(w => {
    let core = w, tail = '';
    for (let i = 0; i < 2; i++) { const m = XC_TAILW.exec(core); if (m && core.length > m[1].length) { tail = m[1] + tail; core = core.slice(0, -m[1].length); } }
    return /^[일이삼사오육칠팔구십백천만억조]{2,}$/.test(core) && /[십백천만억조]/.test(core) ? sinoBig(core) + tail : w;
  }).join(' ');
}
const XC_WORD = /(체력|피통|마력|마나|체마|힘|민첩|지력|지능|능력치|스탯|체(?=\s*\d)|마(?=\s*\d))/g;
const XC_AFTER = /^(?:\s|\d|$|\?|은|는|이|가|을|를|도|만|으로|로|이면|면|이랑|랑|하고|과|와|에서|부터|까지|당|1당|일당|올리|올려|찍|비용|경험치|구간|표)/;
const XC_KEY = { 체력: 'hp', 피통: 'hp', 체: 'hp', 마력: 'mp', 마나: 'mp', 마: 'mp', 체마: 'hpmp', 힘: 'str', 민첩: 'dex', 지력: 'int', 지능: 'int', 능력치: 'stat', 스탯: 'stat' };
function xcWords(s) {
  const out = [];
  for (const m of s.matchAll(XC_WORD)) {
    if (m.index > 0 && s[m.index - 1] !== ' ' && !/(최대|기본|내|제|총)$/.test(s.slice(0, m.index))) continue;      // 낱말 첫머리만 ("최대체력"·"기본체력"은 됨)
    if (!XC_AFTER.test(s.slice(m.index + m[0].length))) continue;          // "힘의뱀", "지력의반지" 같은 이름은 아님
    out.push({ k: XC_KEY[m[1]], at: m.index, end: m.index + m[0].length });
  }
  return out;
}
const XC_NUMRE = new RegExp(NUM99 + '\\s*(에서|부터|까지|으로|로|이면|면|인데|이고|이야|이에요|예요|일\\s*때|만큼|더|짜리)?', 'g');
// 말 속의 수와 그 몫: from(에서·부터) / to(까지·으로·찍으려면…) / cur(이면·인데) / delta(더·만큼·올리려면) / '' (몫을 모름)
function xcNums(s, small) {
  const out = [];
  for (const m of s.matchAll(XC_NUMRE)) {
    const unit = /억|만|천/.test(m[1]);
    let v = 0;
    for (const x of m[1].matchAll(/(\d+(?:\.\d+)?)\s*(억|천만|만|천)?/g)) v += parseFloat(x[1]) * ({ 억: 1e8, 천만: 1e7, 만: 1e4, 천: 1e3 }[x[2]] || 1);
    v = Math.round(v);
    if (!(v > 0)) continue;
    const one = !unit && v === 1;                     // "1당", "1 올리는 데"
    if (!small && !unit && v < 1000 && !one) v *= 1e4;          // "체력 50" = 50만
    const tail = (m[2] || '').replace(/\s/g, ''), end = m.index + m[0].length;
    const after = s.slice(end, end + 12), before = s.slice(Math.max(0, m.index - 3), m.index);
    if (!tail && /^\s*(차|레벨|렙|번|마리|방|개|명|초|분|시간|일\b|퍼|%|배)/.test(after)) continue;      // "3차까지", "99레벨", "10마리"는 능력치 값이 아님
    if (!tail && /^\s*당/.test(after)) { out.push({ v, role: 'per', one: true }); continue; }       // "1만당", "10당": 1당을 물음
    let role = '';
    if (tail === '에서' || tail === '부터') role = 'from';
    else if (tail === '까지' || tail === '으로' || tail === '로' || /^\s*(이|가)?\s*(되|돼|찍|만들|채우|채워|채울|맞추|맞출|맞춰)/.test(after)) role = 'to';
    else if (/^(이면|면|인데|이고|이야|이에요|예요|일때)$/.test(tail)) role = 'cur';
    else if (tail === '만큼' || tail === '더' || /더\s*$/.test(before) || /^\s*(을|를)?\s*(더\s*)?(올리|올려|올릴|올린|늘리|늘려|사|살)/.test(after)) role = 'delta';
    out.push({ v, role, one });
  }
  return out;
}
const XC_COST = /경험치|경치|경험|비용|1\s*당|일\s*당|하나\s*당|구간|교환|영혼사/;
const XC_ASKC = /얼마|몇\s*억|몇\s*조|몇\s*천|필요|들어|드나|들까|드는|들지|드냐|걸려|걸리|걸림/;
const XC_GROWV = /올리|올려|올릴|올린|늘리|늘려|찍으|찍을|찍어|찍는|찍기|찍게|만들|채우|채울|채워|사려|사는\s*데|되려|될려|되면|맞추|맞출|까지|에서|부터/;
const XC_NOT = /사냥|어디|원\s*킬|한\s*방|몇\s*방|추천|적정|몬스터|레벨|렙|회복|물약|포션|드랍|드롭|퀘스트|아이템|장비(?!\s*(?:빼|뺀|없이|벗|제외|말고))|무기|옷/;
const XC_BASEW = /기본|장비\s*(?:빼고|뺀|없이|벗고|제외|말고)|맨몸|순수/;
const XC_RATE = /1\s*당|일\s*당|하나\s*당|구간|(?:^|\s)표(?:$|\s|좀|보|알려)|1\s*올리|하나\s*올리/;
const TNUM = { 1: 1, 2: 2, 3: 3, 4: 4, 일: 1, 이: 2, 삼: 3, 사: 4 };
// "기본 체력 52만이야", "장비 빼고 마력 30만", "장비로 체력 9만 올라" → 화면 값에서 뺄 장비 몫을 기억하라는 말 (화면 ui.js가 기억함)
function myBaseQ(c, out) {
  if (!XC.ok) return false;
  const s0 = xcDigits(c.t.replace(/(\d),(?=\d{3})/g, '$1'));
  if (XC_COST.test(s0) || XC_ASKC.test(s0) || /\?|얼마|몇|어디|사냥|추천|까지|에서|부터|어때|알려/.test(s0)) return false;
  const base = XC_BASEW.test(s0), gear = !base && /장비(?:로|에서|가|만|으로)?\s*(?:체력|마력)/.test(s0);
  if (!base && !gear) return false;
  const ws = xcWords(s0).filter(w => w.k === 'hp' || w.k === 'mp'), vals = [];
  ws.forEach((w, i) => {
    const n = xcNums(s0.slice(w.end, i + 1 < ws.length ? ws[i + 1].at : s0.length), false).find(x => !x.one && x.role !== 'per');
    if (n && n.v > 0 && !vals.some(x => x.k === w.k)) vals.push({ k: w.k, v: n.v });
  });
  if (!vals.length) return false;
  out.kind = 'mybase'; out.base = { gear, vals };
  out.accept = !!(c.direct || c.toks.length <= 8);
  out.score = 100;
  return true;
}
function xpCostQ(c, out) {
  if (!XC.ok) return false;
  const { t, opt, direct } = c;
  const s0 = xcDigits(t.replace(/(\d),(?=\d{3})/g, '$1'));
  if (XC_NOT.test(s0)) return false;
  const ws = xcWords(s0), hasNum = /\d/.test(s0);
  const cx = opt.ctx && opt.ctx.xc && opt.ctx.age <= 120000 ? opt.ctx.xc : null;
  const killQ = /몇\s*마리|마리나|몇\s*시간|얼마나\s*걸|오래\s*걸/.test(s0);
  let ok = ws.length > 0 && (XC_COST.test(s0) || (XC_ASKC.test(s0) && (hasNum || XC_GROWV.test(s0))) || (killQ && XC_GROWV.test(s0)));      // "100만까지 몇 마리 잡아야 돼"
  if (!ok && direct && ws.length && hasNum && /까지|에서|부터/.test(s0) && !(opt.ctx && opt.ctx.hunt)) ok = true;      // 불러서 "힘 300까지"만 말함
  // 이어 묻는 말: 방금 필요 경험치 카드를 봤고 짧게 숫자나 능력치만 말함 ("그럼 120만까지는?", "마력은?", "1만 더 올리면?")
  if (!ok && cx && c.toks.length <= 5 && (hasNum || ws.length)) ok = true;
  if (!ok) return false;
  const me = opt.me && opt.me.job ? opt.me : null;
  const jobT = jobIn(t), job = jobT || (me && me.job) || '';
  const cls = job ? ((D.JB && D.JB.classes) || []).find(x => x.n === job) : null;
  const words = ws.length ? ws : [{ k: cx.items[0].stat, at: 0, end: 0, fol: true }];
  const tm = /([1-4일이삼사])\s*차/.exec(s0), zero = /0\s*부터|영\s*부터|처음부터|맨\s*처음/.test(s0);
  const items = [], seen = new Set(), said = [];
  words.forEach((w, i) => {
    const ks = w.k === 'hpmp' ? ['hp', 'mp'] : [w.k];
    let seg = s0.slice(w.end, i + 1 < words.length ? words[i + 1].at : s0.length);
    if (i === 0) seg = s0.slice(0, w.at) + ' ' + seg;          // 능력치 말 앞의 수도 ("100만 체력 찍으려면")
    for (const k of ks) {
      if (seen.has(k)) continue;
      seen.add(k);
      const it = { stat: k, name: k === 'stat' ? '힘·민첩·지력' : XC_NM[k], mode: '', from: null, to: null, delta: null, src: '' };
      const nums = w.k === 'hpmp' ? [] : xcNums(seg, XC_SMALL(k));
      const f = nums.find(n => n.role === 'from') || nums.find(n => n.role === 'cur'), tt = nums.find(n => n.role === 'to'), d = nums.find(n => n.role === 'delta');
      const plain = nums.filter(n => !n.role && !n.one), rateCue = XC_RATE.test(s0) || nums.some(n => n.one);
      if (f) { it.from = f.v; it.src = 'say'; }
      if (tt) it.to = tt.v;
      if (d) it.delta = d.v;
      if (plain.length) {
        if (it.from == null && it.to == null && it.delta == null && plain.length >= 2) { it.from = plain[0].v; it.to = plain[1].v; it.src = 'say'; }
        else if (it.to == null && it.delta == null) {
          if (/올리|올려|올릴|늘리|늘려/.test(seg) && !/까지|으로|로\s*올/.test(seg)) it.delta = plain[0].v; else it.to = plain[0].v;
        } else if (it.from == null) { it.from = plain[0].v; it.src = 'say'; }
      }
      // 이어 묻는 말: 숫자만 바꿨으면 앞 카드의 시작 값을 그대로 ("그럼 120만까지는?", "체력 120만까지는?")
      const prev = cx && c.toks.length <= 6 ? cx.items.find(x => x.stat === k) : null;
      // 화면에서 읽어 정한 시작 값(auto)은 넘기지 않고 지금 화면·보정 값으로 다시 정한다 (영혼사·2쪽 보정 뒤에 다시 물으면 새 값으로, 2026-12-15)
      if (prev && it.from == null && prev.from != null && prev.src !== 'zero' && !prev.auto && (it.to != null || it.delta != null)) { it.from = prev.from; it.src = prev.src; }
      if (f && XC_BASEW.test(s0) && (k === 'hp' || k === 'mp')) { it.src = 'base'; said.push({ k, v: f.v }); }      // "기본 체력 52만인데": 화면 값과의 차이(장비 몫)를 기억해 둠
      if (it.from != null && it.to != null && it.to < it.from) [it.from, it.to] = [it.to, it.from];
      // "체력 30만인데 3차까지": 그 직업의 승급 기준이 목표
      if (it.to == null && it.delta == null && tm && cls && /까지|승급/.test(s0) && (k === 'hp' || (k === 'mp' && cls.mp))) {
        const row = cls.rows[TNUM[tm[1]] - 1];
        if (row) { it.to = k === 'hp' ? row.hp : row.mp; it.tier = `${row.t}차 ${row.n}`; }
      }
      // 시작 값을 말하지 않았으면 화면에서 읽은 지금 값 (장비 뺀 기본 값을 알면 그것)
      if (it.from == null && zero) { it.from = 0; it.src = 'zero'; }
      if (it.from == null && (k === 'hp' || k === 'mp') && me && (!jobT || jobT === me.job) && (it.to != null || it.delta != null || /지금|현재|내\s/.test(s0))) {
        const base = k === 'hp' ? me.bhp : me.bmp, shown = k === 'hp' ? me.hp : me.mp;
        if (base > 0 || shown > 0) { it.from = base > 0 ? base : shown; it.src = base > 0 ? 'base' : 'screen'; it.auto = true; }
      }
      if (XC_SMALL(k)) { if (it.to != null) it.to = Math.min(it.to, XC_TOP); if (it.from != null) it.from = Math.min(it.from, XC_TOP); }
      if (prev && it.to == null && it.delta == null && it.from != null && prev.to != null && prev.to > it.from && !rateCue) { it.to = prev.to; it.tier = prev.tier; }      // "60만이면?": 앞 카드의 목표 그대로
      if (rateCue && it.to == null && it.delta == null) it.mode = it.from != null && it.src !== 'zero' ? 'at' : 'rate';
      else if (it.delta != null && it.from != null) { it.to = it.from + it.delta; it.mode = 'range'; if (XC_SMALL(k) && it.to > XC_TOP) it.to = XC_TOP; }
      else if (it.delta != null) it.mode = 'delta';
      else if (it.to != null && it.from != null) it.mode = it.from >= it.to ? 'done' : 'range';
      else if (it.to != null) it.mode = 'to';
      else if (it.from != null && it.src !== 'zero') it.mode = 'at';
      else it.mode = 'rate';
      // 셈: 마력은 직업마다 표가 달라 직업을 모르면 주술사·도사 둘 다
      const jobs = (k !== 'mp' ? [''] : cls && cls.mp ? [cls.n] : J.xcMpJobs()).filter(j => J.xcTable(k, j));
      if (!jobs.length) continue;
      it.jobs = jobs;
      const run = (a, b) => jobs.map(j => ({ job: j, r: J.xcRun(k, a, b, j) }));
      if (it.mode === 'range') it.runs = run(it.from, it.to);
      else if (it.mode === 'to') {
        if (XC_SMALL(k)) it.steps = XC_STAT.map(s => s[0]).filter(v => v < it.to).map(v => ({ from: v, runs: run(v, it.to) }));
        else { it.from = 0; it.src = 'zero'; it.runs = run(0, it.to); }
      } else if (it.mode === 'delta' || it.mode === 'rate' || it.mode === 'at') {
        it.table = jobs.map(j => ({ job: j, T: J.xcTable(k, j) }));
        if (it.mode === 'at') it.rate = jobs.map(j => ({ job: j, x: J.xcRate(k, it.from, j) }));
      }
      if (it.tier && cls && cls.mp && k === 'hp') it.also = `마력도 ${J.kn(cls.rows[TNUM[tm[1]] - 1].mp)}까지 올려야 해요`;
      items.push(it);
    }
  });
  if (!items.length) return false;
  // 몇 마리: 직업을 알고 시작 값을 알면 지금 능력치로 가장 좋은 곳에서 한 마리 경험치로 나눔
  const main = items.find(it => it.mode === 'range' && (it.stat === 'hp' || it.stat === 'mp'));
  if (main && job && H99.ok && main.runs && main.runs.length === 1) {
    const hpNow = main.stat === 'hp' ? main.from : (me && me.hp) || 0, mpNow = main.stat === 'mp' ? main.from : (me && me.mp) || 0;
    const b = J.best99(job, hpNow, mpNow);
    if (b && b.x > 0) main.kill = { n: b.n, x: b.x, go: b.a.go, count: Math.ceil(main.runs[0].r.sum / b.x) };
  }
  out.kind = 'xpcost'; out.xc = { items, job, mpJobs: J.xcMpJobs(), kills: /걸려|걸리|걸림|마리|오래/.test(s0), have: me && me.xp >= 0 ? me.xp : -1, fol: !!cx && !ws.length, said };
  out.accept = !!(direct || cx || c.I.ask || /얼마|몇|알려|궁금|\?/.test(t) || (XC_COST.test(s0) && c.toks.length <= 8));      // 듣기만 할 때도 "체력 80만에서 100만까지 경험치"처럼 또렷하면
  out.score = 100;
  return true;
}
// 한 줄 답
function xcSay(r) {
  const X = r.xc, it = X.items[0], nm = it.name, k = it.stat, small = XC_SMALL(k), v = x => J.xcV(k, x);
  const amt = res => res.approx ? '약 ' + J.xpKoA(res.sum) : xpKo(res.sum);
  const one = rs => rs.length > 1 && rs.every(x => Math.round(x.r.sum) === Math.round(rs[0].r.sum) && x.r.approx === rs[0].r.approx) ? [{ job: '', r: rs[0].r }] : rs;      // 직업마다 같으면 한 번만
  const perJob = (arr, f) => arr.length === 1 ? f(arr[0], true) : arr.map((x, i) => `${josa(x.job, '은/는')} ${f(x, i === arr.length - 1)}`).join(', ');
  const merged = T => { const o = []; for (const [e, rt, ax] of T) { const l = o[o.length - 1]; if (l && l[1] === rt) l[0] = e; else o.push([e, rt, !!ax]); } return o; };
  const rateLine = (T, mul, n) => merged(T).slice(0, n).map(([e, rt, ax], i) => `${v(e)}까지${i ? '' : '는'} ${ax ? '약 ' : ''}${xpKo(rt * mul)}`).join(', ');
  let s;
  if (it.mode === 'range') {
    const pre = `${it.src === 'base' ? '기본 ' : it.src === 'screen' ? '지금 ' : ''}${nm} ${v(it.from)}에서`;
    s = `${pre} ${v(it.to)}까지${it.tier ? `(${it.tier} 기준)` : ''} 경험치 ${perJob(one(it.runs), (x, last) => last ? josa(amt(x.r), '이/가') : amt(x.r))} 들어요.`;
    if (it.runs.length === 1 && X.have >= 0 && (it.src === 'screen' || it.src === 'base')) {
      const left = it.runs[0].r.sum - X.have;
      s += left <= 0 ? ' 지금 가진 경험치로 채울 수 있어요.' : ` 지금 가진 경험치를 빼면 ${josa(it.runs[0].r.approx ? '약 ' + J.xpKoA(left) : xpKo(left), '이/가')} 더 필요해요.`;
    }
    if (it.kill && X.kills) s += ` ${josa(nm + ' ' + v(it.from), '이면/면')} ${josa(it.kill.n, '이/가')} 가장 좋은데, 한 마리 ${J.kn(it.kill.x)}씩 약 ${J.kn(J.roughN(it.kill.count))}마리예요.`;
    else if (X.kills && !it.kill) s += !H99.ok ? ' 몇 마리 잡아야 하는지는 셈해 드리지 못해요.' : X.job ? '' : ` 직업을 같이 말해 주면 몇 마리인지도 셈해 드려요.`;
    if (it.also) s += ` ${it.also}.`;
  } else if (it.mode === 'done') s = `${nm} ${josa(v(it.to), '은/는')} 이미 넘었어요.`;
  else if (it.mode === 'to') {
    if (small) {
      const st = it.steps.slice(-3);
      s = st.length ? `${nm} ${v(it.to)}까지는 지금 ${josa(nm, '이/가')} ${st.map(x => `${josa(v(x.from), '이면/면')} ${xpKo(x.runs[0].r.sum)}`).join(', ')}이에요. 지금 ${josa(nm, '을/를')} 같이 말해 주면 정확히 셈해 드려요.`
        : `${nm} ${v(it.to)}까지는 1당 2,000만이에요. 지금 ${josa(nm, '을/를')} 같이 말해 주면 정확히 셈해 드려요.`;
    } else s = `${nm} ${v(it.to)}까지는 0부터 셈하면 경험치 ${perJob(one(it.runs), (x, last) => last ? josa(amt(x.r), '이에요/예요') : amt(x.r))}. 지금 ${josa(nm, '을/를')} 같이 말해 주면 거기서부터${X.kills && H99.ok ? ' 몇 마리인지까지' : ''} 셈해 드려요.`;
  } else if (it.mode === 'at') {
    s = `${nm} ${josa(v(it.from), '이면/면')} ${perJob(it.rate, x => `1당 ${x.x.ax ? '약 ' : ''}${xpKo(x.x.rate)}`)}${small ? '' : `, 1만 올리는 데 ${perJob(it.rate, x => `${x.x.ax ? '약 ' : ''}${xpKo(x.x.rate * 1e4)}`)}`}이에요.`;
  } else {
    const mul = it.mode === 'delta' ? it.delta : small ? 1 : 1e4;
    const head = it.mode === 'delta' ? `${nm} ${v(it.delta)} 올리는 데` : small ? `${josa(nm, '은/는')} 1당` : `${nm} 1만 올리는 데`;
    const T0 = it.table[0].T;
    if (it.table.length === 1) s = `${head} ${rateLine(T0, mul, 4)}이 들어요.${merged(T0).length > 4 ? ' 더 위는 카드에 있어요.' : ''}`;
    else {
      const f0 = it.table.map(x => merged(x.T)[0]), same = f0.every(f => f[1] === f0[0][1]);
      s = same ? `${head} ${f0.every(f => f[0] === f0[0][0]) ? v(f0[0][0]) : it.table.map((x, i) => `${x.job} ${v(f0[i][0])}`).join('·')}까지는 ${xpKo(f0[0][1] * mul)}이고, 그 위는 직업마다 달라서 ${it.table.map(x => `${x.job} 약 ${xpKo(x.T[x.T.length - 1][1] * mul)}`).join(', ')}이에요.`
        : `${head} ${it.table.map(x => `${josa(x.job, '은/는')} ${rateLine(x.T, mul, 2)}`).join(', ')}이에요.`;
    }
  }
  if (X.items.length > 1) {
    const o = X.items[1];
    if (o.mode === 'range') s += ` ${josa(o.name, '은/는')} ${J.xcV(o.stat, o.from)}에서 ${J.xcV(o.stat, o.to)}까지 ${o.runs.map(x => (x.job ? x.job + ' ' : '') + amt(x.r)).join(', ')}이에요.`;
    else s += ` ${o.name}도 카드에 같이 적었어요.`;
  }
  return s;
}

/* ---------- 길찾기 (내비) ----------
   도감에는 맵끼리 이어진 길이 없다. 리파인의 맵은 대부분 바람의나라 클래식과 같아서(2026-12-12 도감 맵 3,442장 가운데 2,723장이 이름·크기까지 같음),
   클래식 지도 DB의 포탈(어느 맵의 몇,몇 칸에서 어느 맵으로 넘어가는지)을 모아 둔 data/nav.json 으로 길을 찾는다 (tools/navdata.py 로 만듦).
   - 출발: 말한 곳("국내성에서"), 말하지 않았으면 내 나라 도성(고구려 국내성, 부여 부여성, 모르면 둘 중 가까운 곳). 거기서 못 가면 가장 가까운 마을
   - 가장 짧은 길: 맵을 옮길 때마다 15칸, 맵 안에서는 걸어가는 칸 수(들어온 자리 = 온 맵으로 돌아가는 포탈 자리)를 더해 셈
   - "세계지도"는 클래식에서는 걸어 다니는 맵이지만, 리파인은 세계지도에서 이어진 지역을 골라 한 번에 간다(공식 공지 10/25). 그래서 그 안은 0칸으로 셈
   - 리파인에서 크기가 바뀐 맵(도감 미니맵과 크기가 다름)은 좌표가 다를 수 있어 되도록 피하고, 지나게 되면 알려 줌
   - 배·NPC로 옮겨 주는 곳, 리파인에만 있는 맵은 자료가 없다 */
const NAV = J.nav = { ok: false, maps: [], byNorm: new Map(), hubs: [], back: new Map(), src: '', at: '', got: 0 };
const NAV_HOP = 15, NAV_ODD = 25, NAV_GUESS = 20, NAV_STATUE = 8, NAV_TP = 30, NAV_SEA = 400, NAV_WORLD = '세계지도';
const navNorm = n => String(n || '').replace(/\s+/g, '').replace(/의/g, '').replace(/0+(\d)/g, '$1');
function buildNav(NV) {
  Object.assign(NAV, { ok: false, maps: [], byNorm: new Map(), hubs: [], back: new Map(), statue: new Map(), tps: [], tpAt: new Set(), src: '', at: '', got: 0, full: false, near: null, dgOnly: new Set() });
  navLrn = { add: [], back: [] }; navRev = null; navIn = null;
  if (!NV || !Array.isArray(NV.m) || !NV.m.length) return;
  Object.assign(NAV, { src: NV.src || '', at: NV.at || '', got: NV.got || 0, full: !!NV.full });      // full: 받을 맵을 다 받음
  NAV.maps = NV.m.map(([n, w, h, p, s], i) => ({ i, n, w, h, out: Array.isArray(p) ? p : null, syn: !!s, dg: '', look: 0 }));
  for (const m of NAV.maps) {
    const k = navNorm(m.n);
    (NAV.byNorm.get(k) || NAV.byNorm.set(k, []).get(k)).push(m.i);
    for (const [x, y, to] of m.out || []) if (!NAV.back.has(m.i + '>' + to)) NAV.back.set(m.i + '>' + to, [x, y]);
  }
  // 도감(리파인) 이름 붙이기 + 모양 확인: 도감 미니맵은 한 칸이 12픽셀(긴 변이 180을 넘지 않게 줄임)이라 칸 수로 크기를 견줄 수 있다
  for (const dm of D.W.maps) for (const nm of [dm.n, ...(dm.al || [])]) {
    let ids = NAV.byNorm.get(navNorm(nm));
    if (!ids) {      // 클래식은 "졸본성", 도감은 "고구려졸본성": 도감 이름으로도 찾게 맞춰 둠
      const t = TOWN_NAT.exec(nm), same = t && NAV.byNorm.get(navNorm(t[2]));
      if (same) NAV.byNorm.set(navNorm(nm), ids = same.slice());
      else for (const [re, to] of NAV_RENAME) {          // 리파인에서 이름만 바뀐 맵
        const old = re.test(nm) && NAV.byNorm.get(navNorm(nm.replace(re, to)));
        if (old) { NAV.byNorm.set(navNorm(nm), ids = old.slice()); break; }
      }
    }
    if (!ids) NAV.dgOnly.add(navNorm(nm));          // 리파인에만 있는 맵 이름: 화면에서 이렇게 읽히면 잘못 읽은 것이 아님 (비슷한 클래식 맵으로 바꾸지 않음)
    for (const i of ids || []) {
    const m = NAV.maps[i];
    if (!m.dg) m.dg = nm;
    if (dm.mm && m.w && m.h && m.look !== 1) {
      const s = Math.min(12, 180 / Math.max(m.w, m.h));
      m.look = Math.abs(m.w * s - dm.mm[3]) <= 1.5 && Math.abs(m.h * s - dm.mm[4]) <= 1.5 ? 1 : -1;
    }
    }
  }
  navStatues();
  navIsle();
  navWorldSplit();
  navExits();
  navShips();
  navTpInit();
  NAV.hubs = (NV.hub || []).filter(i => NAV.maps[i]);
  for (const i of NAV.hubs) NAV.maps[i].hub = true;
  NAV.ok = true;
}
// 도감의 "○○수호상"(인사말 "이곳은 ○○ 입구라네")은 굴 입구 바로 옆에 서 있다. 지도 자료에 그 굴로 가는 문이 없는 맵에는
// 수호상 자리를 입구로 넣는다 (lf 3: 가릉도의 유적·폐허동굴·열대림 같은 곳). 지도 자료에 문이 있는 301곳에서 견줘 보면
// 실제 문은 수호상에서 한 칸 안 31%, 두 칸 안 66%, 세 칸 안 84%였다.
const NAV_STATUE_RE = /^이곳은 (.+?) 입구라네/;
function navStatues() {
  const M = NAV.maps, ones = M.filter(q => /(^|\D)1$/.test(q.n)), byX = new Map();
  for (const n of (D.W && D.W.npcs) || []) {
    const g = /수호상$/.test(n.n) && NAV_STATUE_RE.exec(n.g || '');
    if (!g) continue;
    const X = g[1], seen = new Set();
    if (!byX.has(X)) byX.set(X, ones.filter(q => q.n.includes(X)));
    for (const [mn, x] of n.loc || []) {
      if (seen.has(mn + '|' + x)) continue;
      seen.add(mn + '|' + x);
      const y = Math.max(...n.loc.filter(l => l[0] === mn && l[1] === x).map(l => l[2]));      // 두 칸으로 적힌 수호상: 아래 칸(발 자리)
      const ids = NAV.byNorm.get(navNorm(mn)) || [];
      if (ids.length !== 1) continue;
      const a = ids[0], m = M[a];
      if (m.out && m.out.some(e => M[e[2]] && M[e[2]].n.includes(X))) continue;       // 지도 자료에 그 굴로 가는 문이 있으면 그대로
      const town = mn.replace(/^(고구려|부여)/, ''), c = byX.get(X).filter(q => q.i !== a && (q.n.startsWith(mn) || q.n.startsWith(town)));
      if (c.length !== 1) continue;       // 굴 첫 맵(이름에 ○○, 끝이 1, 마을 이름으로 시작)이 하나로 정해질 때만
      const b = c[0].i;
      (m.out || (m.out = [])).push([x, y, b, 3]);
      if (!NAV.back.has(a + '>' + b)) NAV.back.set(a + '>' + b, [x, y]);
      NAV.statue.set(a + '>' + b, n.n);
    }
  }
}
J.navStatue = (a, b) => NAV.statue.get(a + '>' + b) || '';
/* 환상의섬 섬 사이 길 (2026-12-16 "가릉도·폭염도는 배 타는 방법도"): 클래식 자료에는 가릉도·폭염도의 문이 하나도 없고 고균도-가릉도해변은 8에서 끊겨 있다.
   공략(에펨코리아 2025-11): "고균도 → 비영사천문 동 → 가릉도해변 (217,3)", "가릉도에서 폭염도 (94,98) 건물로 들어감".
   해변9 ↔ 가릉도는 이 맥의 자비스가 걸으며 본 자리(가릉도 (1, 124) ↔ 해변9 (27, 7)), 해변8 ↔ 해변9는 다른 해변 맵처럼 오른쪽 끝 ↔ 왼쪽 끝으로 짐작.
   [맵, x, y, 갈 맵, 닿는 x, y, lf]  lf 1: 본 문 · lf 8: 공략·짐작으로 넣은 문 (실제로 걸어 지나가면 배운 문이 생겨 그쪽을 씀) */
const NAV_ISLE = [
  ['고균도-가릉도해변8', 0, 8, '고균도-가릉도해변7', 29, 8, 8], ['고균도-가릉도해변8', 29, 5, '고균도-가릉도해변9', 0, 5, 8],
  ['고균도-가릉도해변9', 0, 5, '고균도-가릉도해변8', 29, 5, 8], ['고균도-가릉도해변9', 28, 7, '가릉도', 4, 124, 1],
  ['가릉도', 1, 124, '고균도-가릉도해변9', 27, 7, 1], ['가릉도', 94, 98, '폭염도', -1, -1, 8]];
function navIsle() {
  const M = NAV.maps, one = n => { const ids = NAV.byNorm.get(navNorm(n)) || []; return ids.length === 1 ? ids[0] : -1; };
  for (const [an, x, y, bn, bx, by, lf] of NAV_ISLE) {
    const a = one(an), b = one(bn);
    if (a < 0 || b < 0 || (M[a].out || []).some(e => e[2] === b && !(e[3] >= 3))) continue;      // 지도 자료에 생기면 그대로
    (M[a].out || (M[a].out = [])).push([x, y, b, lf]);
    if (!NAV.back.has(a + '>' + b)) NAV.back.set(a + '>' + b, [x, y]);
    if (bx >= 0 && !NAV.back.has(b + '>' + a)) NAV.back.set(b + '>' + a, [bx, by]);
  }
}
/* 배 (2026-12-16 "일본이나 고균도·폭염도·가릉도 같은 경우에는 비서 쓰는 안내까지는 좋은데 배 타는 방법도 찾아서 알려줘"):
   클래식 자료의 긴 선착장 맵(250×30·30×250)은 한 장에 바다 양쪽 끝이 다 들어 있다. 섬선원·매표상이 서 있는 끝이 타는 곳(국내성·부여성 쪽),
   반대쪽 끝이 배에서 내려 나가는 문(일본신궁·동쪽해안가·고균도선착장). 그래서 지도 자료만으로는 바다를 걸어서 건너는 것처럼 나왔다.
   도감에 배를 태워 주는 NPC가 있는 선착장 네 곳만 그 NPC에게 말을 걸어 건너게 하고(lf 7), 그런 NPC가 없는 선착장(상해-고균도·일본-고균도:
   도감에 맵이 없음)과 내리는 쪽에서 돌아가는 배(도감에 NPC가 없음)는 건너지 못하게 한다. 승선권은 아이템 도감의 파는 곳·교환.
   공지: 배에 타면 배 안(배선실)에서 출항을 기다리고, 도착하면 뱃사공에게 말을 걸어 내림 */
const NAV_SHIPS = [['부여-고균도선착장', '부여-섬선원', '부여-고균도승선권'], ['고구려-고균도선착장', '고구려-섬선원', '고구려-고균도승선권'],
  ['부여-일본선착장', '부여-일본섬선원', '부여-일본쾌속승선권'], ['고구려-일본선착장', '고구려-일본섬선원', '고구려-일본승선권']];
const NAV_SHIP = 60;
const navSide = (m, x, y) => ((m.w >= m.h ? x : y) * 2 < Math.max(m.w, m.h) ? 0 : 1);          // 긴 선착장의 어느 쪽 끝인지
const shipWho = n => String(n).replace(/^(부여|고구려)-?/, '');          // "부여-섬선원" → 섬선원, "부여고균도매표상" → 고균도매표상
const won = p => String(p).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '전';
function navShips() {
  const M = NAV.maps, npcs = (D.W && D.W.npcs) || [];
  for (const m of M) if (/선착장$/.test(m.n) && Math.max(m.w, m.h) >= 200) m.sea = true;
  for (const [dock, who, ticket] of NAV_SHIPS) {
    const ids = NAV.byNorm.get(navNorm(dock)) || [];
    if (ids.length !== 1 || !M[ids[0]].sea) continue;
    const m = M[ids[0]], n = npcs.find(q => q.n === who), l = n && (n.loc || []).find(v => navNorm(v[0]) === navNorm(dock));
    if (l) m.ship = { who: shipWho(who), x: l[1], y: l[2], side: navSide(m, l[1], l[2]), ticket, buy: navTicket(ticket, dock) };
  }
}
// 가게 맵이 있는 마을: 그 가게로 들어가는 문이 있는 맵 ("백이의상점" → 국내성)
const navShopTown = shop => {
  const ids = new Set(NAV.byNorm.get(navNorm(shop)) || []), m = NAV.maps.find(q => q.world == null && (q.out || []).some(e => ids.has(e[2]) && !(e[3] >= 3)));
  return m ? townSay(J.navName(m.i)) : '';
};
// 승선권 사는 곳: "고균도매표상 (20, 19)에서 3,000전", "국내성 백이의상점·백삼의상점에서 3,000전", "암표상 (41, 7)에게서 1만3천전"
function navTicket(name, dock) {
  let it = null;
  for (const x of (D.items && D.items.values()) || []) if (x.n === name) { it = x; break; }
  if (!it) return '';
  const npcs = (D.W && D.W.npcs) || [], byId = new Map(npcs.map(n => [n.id, n])), out = [], away = new Map();
  for (const [id, price] of it.sh || []) {
    const n = byId.get(id), l = n && (n.loc || [])[0];
    if (!l) continue;
    if (navNorm(l[0]) === navNorm(dock)) out.push(`${shipWho(n.n)} ${xy(l[1], l[2])}에서 ${won(price)}`);
    else { const k = navShopTown(l[0]) + '|' + price; (away.get(k) || away.set(k, []).get(k)).push(l[0]); }
  }
  for (const [k, shops] of away) { const [town, price] = k.split('|'); out.push(`${town ? town + ' ' : ''}${shops.join('·')}에서 ${won(price)}`); }
  for (const s of it.src || []) {          // "교환: 암표상 — 1만3천전" (그 선착장에 서 있는 NPC만)
    const g = /^교환: (\S+) — (.+?전)$/.exec(s), n = g && npcs.find(q => q.n === g[1] && (q.loc || []).some(v => navNorm(v[0]) === navNorm(dock)));
    if (n) { const l = n.loc.find(v => navNorm(v[0]) === navNorm(dock)); out.push(`${n.n} ${xy(l[1], l[2])}에게서 ${g[2]}`); }
  }
  return out.join(', ');
}
// 배를 타는 쪽에 있으면 그 배 ({ who, x, y, ticket, buy }), 아니면 null. 자리를 모르면 타는 쪽으로 봄
J.navBoard = (a, x, y) => { const m = NAV.maps[a], sh = m && m.ship; return sh && (!(x >= 0) || !(y >= 0) || navSide(m, x, y) === sh.side) ? sh : null; };
J.navShip = a => (NAV.maps[a] && NAV.maps[a].ship) || null;
J.navCabin = name => /배선실$/.test(String(name || '').replace(/\s+/g, ''));          // 배 안 (출항을 기다리거나 가는 중)

/* 세계지도 (2026-12-16 "가릉도에서 중국 복건성 가고 싶다고 하면"): 리파인은 "이어진 지역이면 한 번에 이동, 한반도 지역과 중국 지역은
   서로 이동할 수 없음"(11월 공지). 클래식 자료의 세계지도 한 장을 한반도·중국·(고균도처럼 어느 쪽인지 모르는 곳) 세 장으로 나눈다.
   걸어서 중국으로 가는 길은 지도 자료 그대로 12지신의유적 → 압록강 → 국경지대 → 대방성입구 → 대방성 */
const NAV_KR_WORLD = ['12지신의유적', '국내성', '부여성', '천상계제일계', '북방대초원01', '용궁', '산적소굴', '극지방입구'];
function navWorldSplit() {
  const M = NAV.maps, wl = NAV.byNorm.get(navNorm(NAV_WORLD)) || [];
  if (wl.length !== 1 || !M[wl[0]].out) return;
  const W = wl[0], kr = new Set(NAV_KR_WORLD.flatMap(n => NAV.byNorm.get(navNorm(n)) || []));
  const reg = new Map(M[W].out.map(e => [e[2], kr.has(e[2]) ? 'kr' : 'cn']));
  const ship = i => /선착장|배선실/.test(M[i].n);
  // 세계지도로 나가는 맵의 지역: 세계지도에서 고를 수 있는 곳이면 그 지역, 아니면 배·세계지도를 빼고 걸어서 닿는 가장 가까운 고를 수 있는 곳의 지역
  const regionOf = s => {
    if (reg.has(s)) return reg.get(s);
    const seen = new Set([s]), q = [s];
    for (let h = 0; h < q.length; h++) for (const e of M[q[h]].out || []) {
      const v = e[2];
      if (v === W || seen.has(v) || !M[v] || ship(v)) continue;
      if (reg.has(v)) return reg.get(v);
      seen.add(v); q.push(v);
    }
    return '';
  };
  const mk = world => { const i = M.length; M.push({ i, n: M[W].n, w: M[W].w, h: M[W].h, out: [], syn: M[W].syn, dg: M[W].dg, look: M[W].look, world }); wl.push(i); return i; };
  M[W].world = 'kr';
  // 클래식 자료의 용궁 ↔ 상해3 바닷길은 리파인에서 확인되지 않음 (사용자: 중국은 12지신의유적 쪽으로 걸어서 감). 다른 길이 없을 때만 쓰고(lf 6),
  // 실제로 걸어서 지나가면 배운 문으로 바뀜. 용궁 ↔ 고구려-일본선착장도 같은 클래식 바닷길 (배 길을 넣으며 국내성 → 세계지도 → 용궁 → 선착장으로 돌아가던 것)
  for (const [p, q] of [['용궁', '상해3'], ['상해3', '용궁'], ['용궁', '고구려-일본선착장'], ['고구려-일본선착장', '용궁']]) {
    const a = (NAV.byNorm.get(navNorm(p)) || [])[0], b = (NAV.byNorm.get(navNorm(q)) || [])[0];
    for (const e of (a != null && M[a].out) || []) if (e[2] === b && !e[3]) e[3] = 6;
  }
  const cn = mk('cn'), none = mk('');
  M[cn].out = M[W].out.filter(e => reg.get(e[2]) === 'cn');
  M[W].out = M[W].out.filter(e => reg.get(e[2]) === 'kr');
  for (const m of M) {
    if (m.world != null || !m.out) continue;
    for (const e of m.out) if (e[2] === W) {
      const r = regionOf(m.i);
      if (r === 'kr') continue;
      e[2] = r === 'cn' ? cn : none;          // 고균도·고균도선착장: 어느 쪽인지 모름 → 고를 곳이 없는 세계지도
      NAV.back.set(m.i + '>' + e[2], [e[0], e[1]]);
    }
  }
  // 세계지도로 나가는 문이 있는 성(졸본성·평양성 같은 고구려·부여 성 17곳)이 클래식 자료에는 세계지도의 고를 곳에 없음.
  // 리파인 세계지도에서는 고를 수 있음 (2026-12-16 사용자: "국내성에서 세계지도로 가면 거기서 졸본으로 바로 갈 수 있는데 국내성→평양→졸본성으로 안내하네").
  // 고르면 그 성의 세계지도 문 자리에 내린다고 봄. 지도 위 자리는 몰라서 -1
  // 환상의섬(고균도선착장 (9, 29)·고균도 (0, 107)에서 나가는 세계지도)도 같은 식으로 그 둘을 고를 수 있게 함 ("고균도선착장에서 세계지도로 나가 고균도로")
  for (const m of M) {
    if (m.world != null || !m.out) continue;
    for (const e of m.out) {
      const w = M[e[2]];
      if (w && w.world != null && (w.world === '' || /성$|산해관$/.test(m.n)) && !w.out.some(f => f[2] === m.i)) w.out.push([-1, -1, m.i]);
    }
  }
}
// 세계지도에 있는 것으로 읽혔을 때 어느 쪽 세계지도인지: 앞 맵과 이어진 쪽, 모르면 지금 좌표에서 가장 가까운 고를 곳이 있는 쪽
J.navPickWorld = (ids, prev, x, y) => {
  const M = NAV.maps, w = ids.filter(i => M[i] && M[i].world != null);
  if (w.length < 2) return ids;
  let pick = prev >= 0 && M[prev] ? w.filter(i => J.navNear(prev).has(i)) : [];
  if (pick.length !== 1 && x >= 0 && y >= 0) {
    let best = -1, bd = 1e9;
    for (const i of w) for (const e of M[i].out || []) { if (e[0] < 0) continue; const d = Math.abs(e[0] - x) + Math.abs(e[1] - y); if (d < bd) { bd = d; best = i; } }
    pick = best >= 0 ? [best] : [];
  }
  return pick.length === 1 ? [...ids.filter(i => !w.includes(i)), pick[0]] : ids;
};
// 문 자료가 없는 건물(장안성주막·고균도주막·부여성의 주막들 같은 곳): 들어오는 문이 한 맵에서만 오면 아래쪽 문으로 그 맵에 나간다고 본다
// (문 자료가 있는 건물 128곳 가운데 126곳이 아래 끝 두 줄에 문이 있음). lf 5: 가로 자리를 모르는 나가는 문
const NAV_HOUSE = /(주막|대장간|갑옷점|푸줏간|잡화점|옷점|약방|상점|의집|네\d?)$/;
function navExits() {
  const M = NAV.maps, from = new Map();
  for (const m of M) for (const e of m.out || []) { const b = M[e[2]]; if (b && !b.out && b.i !== m.i) (from.get(b.i) || from.set(b.i, new Set()).get(b.i)).add(m.i); }
  for (const [b, s] of from) {
    const a = [...s][0];
    if (s.size !== 1 || !NAV_HOUSE.test(M[b].n) || M[b].w * M[b].h > 2500 || M[a].world != null) continue;
    M[b].out = [[-1, M[b].h - 1, a, 5]];
    if (!NAV.back.has(b + '>' + a)) NAV.back.set(b + '>' + a, [Math.round(M[b].w / 2), M[b].h - 1]);
  }
}
/* 비서 (2026-12-16 "가릉도에서 복건성 가고 싶다고 하면 비서가 있으면 장안성에서 세계지도로, 없으면 국내성·부여성으로 가게 하고 알아본 다음 화살표로"):
   걸어서 이어진 길이 없는 곳(가릉도 같은 섬, 문 자료가 없는 곳)에서는 먼저 비서로 옮기는 길을 낸다. 아이템 도감·공지(2026-11):
   장안성비서 → 장안성 황궁 아래 가운데(11월 변경), 국내성비서(모든 주막에서 팖)·부여성비서 → 그 도성 주막, 노란비서·귀환(도적·주술사·도사) → 자기 나라 주막,
   고균도비서(고균도·가릉도·폭염도 주막에서 팖) → 고균도 주막, 일본신궁비서(일본주막에서 팖) → 일본 주막 */
const NAV_TPS = [['장안성비서', '장안성', 0, ''], ['국내성비서', '국내성', 1, '모든 주막'], ['부여성비서', '부여성', 1, ''], ['고균도비서', '고균도', 1, '고균도·가릉도·폭염도 주막'], ['일본신궁비서', '일본신궁', 1, '일본주막']];
function navTpInit() {
  const M = NAV.maps;
  NAV.tps = []; NAV.tpAt = new Set();
  for (const [item, town, inn, buy] of NAV_TPS) {
    const t = NAV.byNorm.get(navNorm(town)) || [];
    if (t.length !== 1) continue;
    const ids = inn ? [...new Set((M[t[0]].out || []).filter(e => M[e[2]] && /주막/.test(M[e[2]].n)).map(e => e[2]))] : [t[0]];
    if (!ids.length) continue;
    NAV.tps.push({ item, say: buy ? `${item}(${buy}에서 팔아요)` : item, town: inn ? `${townSay(town)} 주막` : townSay(town), ids });
    ids.forEach(i => NAV.tpAt.add(i));
  }
}
// 비서가 따로 없어도 되는 곳: 노란비서(자기 나라 주막)와 국내성비서(모든 주막에서 팖) → 국내성·부여성 주막
function navHome(nation) {
  const g = NAV.tps.find(o => o.item === '국내성비서'), b = NAV.tps.find(o => o.item === '부여성비서');
  const ids = [...(g ? g.ids : []), ...(nation !== '고구려' && b ? b.ids : [])];
  return { item: '노란비서', say: '노란비서나 국내성비서(모든 주막에서 팔아요)', town: nation === '고구려' ? '국내성 주막' : nation === '부여' ? '부여성·국내성 주막' : '국내성·부여성 주막', ids, home: true };
}
function navTpOpts(to, nation, homeOnly) {
  const out = [];
  for (const o of [...(homeOnly ? [] : NAV.tps), navHome(nation)]) {
    if (!o.ids.length) continue;
    const r = navRoute(o.ids, to);
    if (r) out.push({ o, r, c: r.cost + NAV_TP });
  }
  return out.sort((a, b) => a.c - b.c);
}
const navTpPack = x => ({ item: x.o.item, say: x.o.say, town: x.o.town, home: !!x.o.home, from: x.r.from, steps: x.r.steps, cost: x.c });
J.navTpArrival = i => NAV.tpAt.has(i) || !!(NAV.maps[i] && /주막|왈숙|연실/.test(NAV.maps[i].n));      // 비서·귀환으로 닿는 곳 (걸어 들어온 문으로 배우지 않음)
// 걸어서 못 가는 곳에서: [지금 맵 → (비서) → 닿는 곳] 을 첫 단계(lf 4)로 붙인 길. tp: 쓸 비서, tp.alt: 그 비서가 없을 때(노란비서·국내성비서)
function navTpRoute(st, to, nation) {
  const opts = navTpOpts(to, nation);
  if (!opts.length) return null;
  const home = opts.find(x => x.o.home);
  let best = opts[0];
  // 가장 빠른 것이 국내성·부여성 주막으로 가는 비서면 노란비서·국내성비서 길 하나로 (비서가 따로 없어도 됨)
  if (home && best !== home && /^(국내성|부여성)비서$/.test(best.o.item) && home.c <= best.c + NAV_TP) best = home;
  const r = best.r;
  return { from: st[0], to: r.to, steps: [[st[0], -1, -1, r.from, 4], ...r.steps], odd: r.odd, learned: r.learned, statue: r.statue, cost: best.c,
    tp: Object.assign(navTpPack(best), { alt: home && best !== home ? navTpPack(home) : null }) };
}
// 걸어서 갈 수는 있지만 비서가 훨씬 빠를 때 덧붙일 말 (국내성에서 복건성: 12지신의유적·압록강을 지나는 길 대신 장안성비서)
//   국내성·부여성비서는 한반도·중국 세계지도를 둘 다 지나는 먼 길에만 (국내성에서 부여흉가처럼 가까운 길에는 덧붙이지 않음)
function navTpHint(R, to, nation) {
  if (!R || !R.steps.length) return null;
  const cross = new Set(R.steps.map(s => NAV.maps[s[0]].world).filter(w => w != null)).size > 1;
  const b = navTpOpts(to, nation).find(x => !x.o.home && (cross || !/^(국내성|부여성)비서$/.test(x.o.item)));
  if (!b || R.cost - b.c < 150 || R.steps.length - b.r.steps.length < 3) return null;
  return navTpPack(b);
}
// 출발할 도성: 국적이 고구려면 국내성, 부여면 부여성, 모르면 둘 다(가까운 쪽)
const navCaps = nation => (nation === '고구려' ? ['국내성'] : nation === '부여' ? ['부여성'] : ['국내성', '부여성']).flatMap(n => NAV.byNorm.get(navNorm(n)) || []);
J.navName = i => { const m = NAV.maps[i]; return m ? m.dg || m.n : ''; };
J.navFloor = i => { const m = /(\d+)\s*층?$/.exec(J.navName(i)); return m ? +m[1] : 0; };
// 도감에서 이 맵을 열 수 있는 개체 (맵 카드, 없으면 굴 카드)
J.navEntity = i => { const n = J.navName(i); return REF.get('map:' + n) || REF.get('area:' + baseOf(n)) || null; };
function heapPush(h, v) { h.push(v); let i = h.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (h[p][0] <= v[0]) break; h[i] = h[p]; i = p; } h[i] = v; }
function heapPop(h) {
  const top = h[0], last = h.pop();
  if (h.length) { let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < h.length && h[l][0] < (m === i ? last[0] : h[m][0])) m = l; if (r < h.length && h[r][0] < (m === i ? last[0] : h[m][0])) m = r; if (m === i) break; h[i] = h[m]; i = m; } h[i] = last; }
  return top;
}
/* starts: 출발 맵 번호들, to: 도착 맵 번호 Set → { from, to, steps: [[지금 맵, x, y, 다음 맵]…], odd: 바뀐 맵을 지나는지 } | null
   sp: 출발 맵에서 지금 자리 [x, y] (게임 화면에서 읽은 것). 없으면 맵 가운데, 배가 있는 선착장이면 배 타는 곳 */
function navRoute(starts, to, sp) {
  const M = NAV.maps;
  if (!starts || !starts.length || !to.size) return null;
  const dist = new Map(), prev = new Map(), heap = [];
  const push = (c, i, p, k, pk, step) => { const d = dist.get(k); if (d != null && d <= c) return; dist.set(k, c); prev.set(k, [pk, step]); heapPush(heap, [c, i, p, k]); };
  for (const s of starts) push(0, s, -1, s + ',-1', null, null);
  while (heap.length) {
    const [c, i, p, k] = heapPop(heap);
    if (c > dist.get(k)) continue;
    if (to.has(i)) {
      const steps = [];
      for (let q = k; q; ) { const [pk, step] = prev.get(q); if (step) steps.push(step); q = pk; }
      steps.reverse();
      const start = steps.length ? steps[0][0] : i;
      return { from: start, to: i, steps, odd: [start, ...steps.map(s => s[3])].some(j => M[j].look < 0), learned: steps.some(s => s[4] === 1 || s[4] === 2), statue: steps.some(s => s[4] === 3), exit: steps.some(s => s[4] === 5), sea: steps.some(s => s[4] === 6), ship: steps.some(s => s[4] === 7), guess: steps.some(s => s[4] === 8), cost: c };
    }
    const m = M[i];
    if (!m.out) continue;
    const pos = (p >= 0 && NAV.back.get(i + '>' + p)) || (p < 0 && sp && sp[0] >= 0 && sp[1] >= 0 ? sp : null) || (m.ship ? [m.ship.x, m.ship.y] : [m.w / 2, m.h / 2]), world = m.n === NAV_WORLD;
    const side = m.sea ? navSide(m, pos[0], pos[1]) : -1;          // 바다 양쪽 끝이 한 장에 든 선착장: 지금 있는 쪽
    for (const [x, y, b, lf] of m.out) {
      if (!M[b]) continue;
      let f = lf, walk = world ? 0 : Math.abs((x < 0 ? m.w / 2 : x) - pos[0]) + Math.abs(y - pos[1]);
      if (side >= 0 && x >= 0 && navSide(m, x, y) !== side) {          // 바다 건너편 문: 이쪽에서 떠나는 배가 있을 때만 배를 타고 (lf 7)
        if (!m.ship || m.ship.side !== side) continue;
        f = 7; walk = Math.abs(m.ship.x - pos[0]) + Math.abs(m.ship.y - pos[1]) + NAV_SHIP;
      }
      const nc = c + walk + NAV_HOP + (M[b].look < 0 ? NAV_ODD : 0) + (f === 2 || f === 8 ? NAV_GUESS : f === 3 || f === 5 ? NAV_STATUE : f === 6 ? NAV_SEA : 0);
      push(nc, b, i, b + ',' + i, k, f ? [i, x, y, b, f] : [i, x, y, b]);
    }
  }
  return null;
}
// 도감 개체 → 갈 곳 (클래식 맵 번호들). floor: "10층"
function navTarget(e, floor) {
  const ids = new Set(), add = nm => (NAV.byNorm.get(navNorm(nm)) || []).forEach(i => ids.add(i));
  let names = [], label = e.name, npc = null;
  if (e.type === 'npc') {
    const loc = e.ref.loc || [];
    names = loc.map(l => l[0]);
    if (loc[0]) npc = { name: e.name, map: loc[0][0], x: loc[0][1], y: loc[0][2] };
  } else if (e.type === 'mob') names = e.ref.maps || [];
  else if (e.type === 'map') { names = [e.name]; label = navSayName(e.name); }
  else if (e.type === 'area') {
    if (NAV.byNorm.has(navNorm(e.name))) names = [e.name];      // "용궁": 지역 이름과 같은 맵
    else {
      names = e.ref.names || [];
      if (HUNT_REGIONS.some(([b]) => b === e.name)) {      // 일본·중국 같은 큰 지역: 그 지역의 마을
        const hubs = names.flatMap(n => NAV.byNorm.get(navNorm(n)) || []).filter(i => NAV.maps[i].hub);
        if (hubs.length) { hubs.forEach(i => ids.add(i)); names = []; }
      }
    }
  }
  if (floor && names.length > 1) {
    const f = names.filter(n => { const m = /(\d+)\s*층?$/.exec(n); return m && +m[1] === floor; });
    if (f.length) { names = f; label = `${e.name} ${floor}층`; } else floor = 0;
  } else floor = 0;
  names.forEach(add);
  return { ids, label, npc, floor, names };
}
// 말에서 "10층", "십 층"
function navFloorIn(t) {
  const m = /(\d{1,3})\s*층/.exec(t);
  if (m) return +m[1];
  const s = /([이삼사오육칠팔구]?십[일이삼사오육칠팔구]?|[일이삼사오육칠팔구])\s*층/.exec(t);
  return s ? sinoNum(s[1]) || ({ 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 })[s[1]] || 0 : 0;
}
const NAV_CUE = /(^|\s)(가자|갈래)(?=$|\s|[?.,!])|가고\s*싶|(^|\s)(루트|경로)(?=$|\s|[?.,!])|(?<!는)\s길\s*\??$|가는\s*(길|법|방법|루트|경로|좌표)|어떻게\s*(가(?!져|지고|질)|갈|들어가|찾아가|이동)|가려면|가려고(?!\s*했)|갈\s*수\s*있|길\s*(좀|을|알려|안내|가르쳐|찾)|길찾기|길\s*찾아|내비|네비|안내해|데려다|입구\s*(가|는|어디|위치|좌표|좀|알려)|들어가는\s*(곳|길|법|데|입구|문)|어디로\s*들어가|어디서\s*들어가|이동\s*경로/;
// "해파리장군굴 가는 길"처럼 말이 "가는 길"로 딱 끝나면 부르지 않아도 묻는 말로 받음. 앞에 "나·지금·이제" 같은 말이 있으면
//   "나 지금 용궁 가는 길"(가는 중이라는 혼잣말)일 수 있어 받지 않음. "용궁 가는 길 멀다"처럼 뒤에 말이 더 있으면 그대로 안 받음 (2026-12-15)
const NAV_BARE = /가는\s*길\s*\?*$/;
// 갈 곳 없이 길만 물은 말 ("내비 켜줘"→"길찾기 켜줘", "길 알려줘", "어떻게 가?", "길 안내 시작"): 방금 본 곳으로 가거나, 없으면 쓰는 법 카드
const NAV_HELP_W = /^(길찾기|길|안내|찾기|찾아|찾아줘|알려|알려줘|가르쳐|가르쳐줘|좀|켜|켜줘|켜봐|켜기|시작|시작해|시작해줘|해|해줘|해봐|모드|기능|부탁해|명령어|명령|사용법|쓰는|쓰는법|법|방법|어떻게|어케|써|써요|해요|뭐야|뭐|뭔데|줘|주세요|하는|하는법|이거|그거|그럼|그러면|혹시|이제|자|가|가요|가야|가야돼|가야해|가는|가는길|가는법|갈까|가지|가냐|가나|가면|돼)$/;
const NAV_HELP_GO = /^(길찾기|길|안내|가|가요|가야|가야돼|가야해|가는|가는길|가는법|갈까|가지|가냐|가나)$/;
const navHelpQ = t => { const ws = t.replace(/[?.,!]/g, ' ').split(/\s+/).filter(Boolean); return ws.length > 0 && ws.length <= 6 && ws.some(w => NAV_HELP_GO.test(w)) && ws.every(w => NAV_HELP_W.test(w)); };
const NAV_SELF = /(^|\s)(나|난|내가|저|전|제가|우리|우린|지금|이제|벌써|아직|곧|막|방금)(\s|$)/;
const navBareAsk = t => NAV_BARE.test(t) && !NAV_SELF.test(t);
const NAV_NOT = /가는\s*(중|길이야|길이다|길인데|길이었)|가고\s*있/;       // "용궁 가는 중이야" 같은 혼잣말
// 부르지 않고 한 말은 묻는 말투일 때만 ("용궁 가는 길 멀다"에는 반응하지 않게)
const NAV_ASK = /어떻게|어디|알려|가르쳐|안내|찾아|가려면|가는\s*(법|방법)|내비|네비|길찾기|\?|줘|줄래|가요|가나|가냐|가지|갈까|돼|되나|되냐|해야|야\s*$/;
const NAV_SAY = /^(은|는|은요|는요|이면|면|이라면|라면|으로|로|에서|에서는|에서도|부터|까지|가는|길|좀|어때|어떻게|그럼|그러면|가|가요|가야|돼|되나)$/;
// 길 묻는 말을 빼고 남은 말 ("사슴굴 가는 길 알려줘" → "사슴굴"): 이름의 일부로 다시 찾을 때
const NAV_WORDS = /^(가는|가는길|길|길좀|법|방법|루트|경로|좌표|가려면|어떻게|어케|가|가요|가야|가야돼|가야해|갈|갈까|가지|가나|가냐|들어가|들어가는|들어가요|입구|입구가|알려줘|알려|알려줄래|가르쳐줘|안내|안내해줘|안내해|찾아줘|찾아가는|좀|내비|네비|길찾기|돼|해|줘|요|어디|어디야|어딨어|데|곳|에|좀|나|그|이)$/;
const navStrip = t => t.replace(/\?/g, ' ').split(' ').filter(w => w && !NAV_WORDS.test(w) && !NAV_WORDS.test(w.replace(/(을|를|은|는|이|가|로|으로|요)$/, ''))).join(' ');
const navPlace = e => e && ['area', 'map', 'npc', 'mob'].includes(e.type);
// 출발지를 뺀 나머지에서 갈 곳 이름만: 층은 따로 셈("흉가 3층"의 3층), 붙여 쓴 "흉가가고싶어·흉가가는길"은 떼어 냄
const navRest = t => navStrip(t.split(' ').map(w => w.length > 3 ? w.replace(/(으로|로|를|을)?(가고\s*싶\S*|가는\s*(길|법)\S*|가려면\S*|갈래\S*|가자\S*|가야\S*|어떻게\S*)$/, '') || w : w).join(' '))
  .replace(/(^|\s)(\d{1,3}|[이삼사오육칠팔구]?십[일이삼사오육칠팔구]?|[일이삼사오육칠팔구])\s*층\S*/g, ' ').replace(/\s+/g, ' ').trim();
// 남은 말로 갈 곳 다시 찾기 (이름 일부·조금 틀린 이름도): { e, more: 마을마다 있는 같은 굴 }
function navResolve(text, opt) {
  if (!text) return null;
  const r = understandQ(text, Object.assign({}, opt, { direct: true, ctx: null, noNav: true }));
  if (r.kind === 'entity' && navPlace(r.e)) return { e: r.e, more: r.how === 'family' ? (r.fam || r.alts || []).filter(navPlace) : [] };
  if (r.kind === 'list' && r.items && r.items.length && r.items.every(navPlace)) return { e: r.items[0], more: r.items.slice(1, 60) };
  return null;
}
// 지금 있는 곳을 말한 말 (2026-12-16 "내가 만약에 졸본성에 있어 근데 흉가를 가고 싶어서 이야기하니까 국내성흉가를 가게 하네":
//   "졸본성인데 흉가 가고 싶어"·"졸본성에 있는데 흉가 어떻게 가"가 졸본성 가는 길이 됐음). 이름 바로 뒤 (같은 낱말 안), "에" 다음 낱말, 띄어 쓴 다음 낱말
// 말 맨 앞의 출발지와 그 뒤 말: "화산굴에서 …"·"화산굴 3층인데 …"·"군내성에서 …" (2: 출발지 층, 5: 그 뒤 말)
const NAV_OM = /^(?:(?:나|난|내가|저|제가|지금|현재|만약에|만약|혹시)\s+)*(\S+?)(?:\s*(\d{1,3})\s*층)?(에서|에서부터|부터|인데|이야|이면|에\s*있는데|에\s*있어|에\s*있으면|에\s*있음|에\s*왔는데)(는|도|요)?[,.]?\s+(.+)$/;
const NAV_AT_SUF = /^(인데|이야|이고|이니까|니까|이라서|라서|이거든|거든|이라면|라면|이면|에있|에와있|에왔|에도착)|^(야|고|임|면)$/;
const NAV_AT_NEXT = /^(있|와있|왔|도착)/;
const NAV_AT_SEP = /^(인데|이야|이면|에있|에서|에서부터|부터)/;
const NAV_FILL = /^(가고|가고싶어|가고싶은데|싶어|싶어요|싶은데|싶다|싶음|가자|갈래|가려면|가려고|가야|가야돼|가야해|어떻게|어케|어떡해|빨리|근데|그런데|그럼|있는데|있어|있어요|있음|있으면|와있어|왔는데|왔어|도착했는데|해줘|알려줘|알려|줘|좀)$/;
function navQ(c, out) {
  const { t, toks, I, cands, opt, direct, tokenAt } = c;
  if (!NAV.ok || opt.noNav || I.quest || I.recipe || I.drop || I.sell || I.learn) return false;
  const cue = NAV_CUE.test(t) && (direct || !NAV_NOT.test(t));
  let floor = navFloorIn(t);
  const cx = opt.ctx, ask = direct || NAV_ASK.test(t);
  const bare = navHelpQ(t);        // 갈 곳 없이 길만 물은 말: 이름은 찾지 않음 ("길 안내 시작" 속 "시작"이 초보미궁시작으로 가지 않게)
  if (!bare && cands.some(x => !navPlace(x.e))) return false;          // 아이템·퀘스트 이름이 섞이면 길 물음이 아님
  // 한 곳이 여러 열쇠로 걸리면("천안궁성에서" 속의 천안궁·천안궁성) 가장 긴 것 하나만: 출발지가 갈 곳으로도 잡히지 않게
  const one = new Map();
  for (const x of cands) { const b = one.get(x.e); if (!b || x.end - x.pos > b.end - b.pos) one.set(x.e, x); }
  const pl = bare ? [] : [...one.values()].sort((a, b) => a.pos - b.pos);
  let target = null, origin = null, more = [];
  const atTok = new Set();          // 출발지 뒤의 "있는데·에서" 같은 낱말 (갈 곳을 다시 찾을 때 뺌)
  for (const x of pl) {
    const tk = tokenAt(x.end - 1), i = tk ? toks.indexOf(tk) : -1, nx = i >= 0 ? toks[i + 1] : null, suf = tk ? tk.k.slice(x.end - tk.s) : '';
    // 출발지: "졸본성에서", 지금 있는 곳을 말한 "졸본성인데·졸본성이야·졸본성이면·졸본성에 있는데·졸본성에 왔는데"
    const from = tk && /(에서|에서부터|부터)(는|도|은|요)?$/.test(tk.k), sep = nx && (suf === '에' || suf === '') && (NAV_AT_NEXT.test(nx.k) || NAV_AT_SEP.test(nx.k));
    // "인데·이면·에 있는데"는 그 뒤에 갈 곳일 수 있는 말이 남았을 때만 ("국내성 사슴굴이면 어떻게 가"의 사슴굴은 갈 곳)
    const at = tk && !origin && (from || ((NAV_AT_SUF.test(suf) || (suf === '에' && nx && NAV_AT_NEXT.test(nx.k)) || (suf === '' && nx && NAV_AT_SEP.test(nx.k)))
      && toks.slice(i + (sep ? 2 : 1)).some(y => !NAV_FILL.test(y.k) && !NAV_WORDS.test(y.k) && !NAV_SAY.test(y.k) && !NAV_WORDS.test(y.k.replace(/(을|를|은|는|이|가|로|으로|요)$/, '')))));
    if (at) { origin = x.e; if (sep) atTok.add(i + 1); }
    else target = x.e;                                  // 뒤에 말한 곳이 갈 곳
  }
  // 출발지에 붙은 층("국내성흉가 3층에서 흑해골굴 가는 길"의 3층)은 갈 곳의 층이 아님: 갈 곳의 층은 출발지 뒤에서만 셈
  if (origin) { const o = pl.find(x => x.e === origin), otk = o && tokenAt(o.end - 1); if (otk) floor = navFloorIn(t.slice(otk.e)); }
  // 두 글자 이하 이름만 걸렸는데 그 뒤에 어디에도 안 걸린 낱말이 남았으면 길로 정하지 않고 다음 단계(소리로 찾기)로
  //   ("비밀 세자 개집 가는 법": NPC "비밀" + 비밀세작의집을 조금 틀리게 들은 것, 2026-12-15 시험)
  const tc = target && pl.find(x => x.e === target);
  if (tc && tc.key.L <= 2 && toks.some(x => x.s >= tc.end && !cands.some(c => x.s < c.end && x.e > c.pos) && !isStop(x.k) && !/\d|층/.test(x.k)
    && !NAV_WORDS.test(x.k) && !NAV_SAY.test(x.k) && !NAV_SAY.test(x.k.replace(PARTICLE, '')))) return false;
  // 출발지 이름이 도감 낱말로 바로 안 잡힌 말 ("화산굴에서 진시황릉 가는 길"·"화산굴 3층인데 …"): 맨 앞 낱말을 일부 이름으로 다시 찾아 출발지로
  //   (2026-12-16: 출발지를 놓쳐 국내성에서 가는 길로 답했음). 그 뒤 말이 지금 잡은 갈 곳과 같을 때만
  let ofl = 0;
  if (!origin && target && cue) {
    const om = NAV_OM.exec(t), o = om && navResolve(om[1], opt);
    if (o && o.e !== target && navTarget(o.e, 0).ids.size) {
      const g = navResolve(navRest(om[5]), opt);
      if (g && (g.e === target || g.more.includes(target))) { origin = o.e; ofl = +om[2] || 0; floor = navFloorIn(om[5]); }
    }
  }
  if (!target && origin && cue) {
    // "국내성에서 자호굴 가는 길": 갈 곳을 이름의 일부로만 말함 → 출발지 낱말을 뺀 나머지로 다시 찾음 (길을 보던 중이어도)
    const o = pl.find(x => x.e === origin), words = t.replace(/\?/g, ' ').split(' ').filter(w => nk(w));
    const drop = new Set(toks.map((x, k) => x.s < o.end && x.e > o.pos ? k : -1).filter(k => k >= 0));
    atTok.forEach(k => drop.add(k));
    const got = navResolve(navRest(words.filter((w, k) => !drop.has(k)).join(' ')), opt);
    if (got) { target = got.e; more = got.more; }
  }
  if (!target && origin && !(cx && cx.nav)) { target = origin; origin = null; }
  // 이어 묻는 말: 길을 보다가 "10층은?", "부여성에서는?", 다른 카드를 보다가 "거기 어떻게 가?"
  if (!target && cx) {
    const demo = toks.some(x => isDemo(x.k));
    const rest = toks.filter(x => !(/\d|층/.test(x.k) || isStop(x.k) || isDemo(x.k) || NAV_SAY.test(x.k) || NAV_SAY.test(x.k.replace(PARTICLE, '')) || (origin && pl.some(p => tokenAt(p.end - 1) === x))));
    if (cx.nav && (floor || origin || (cue && demo)) && !rest.length) {
      // "부여성에서는?": 마을마다 있는 굴이면 그 마을에서 가까운 것으로 다시 고름. "10층은?": 지금 길의 굴 그대로
      return navOut(out, cx.nav.e, floor || (origin ? cx.nav.floor : 0), origin || (floor ? cx.nav.origin : null), opt, direct || (cx.age || 0) <= 120000, origin ? cx.nav.more : null);
    }
    if (cue && (demo || bare)) {        // "거기 어떻게 가?", 카드를 보다가 그냥 "어떻게 가?"·"길 알려줘"·"내비 켜줘"
      const e = navPlace(cx.e) ? cx.e : cx.hunt && cx.items && cx.items[0] ? cx.items[0] : null;      // 사냥터 카드: 가장 좋은 곳
      if (e) return navOut(out, e, floor, origin, opt, demo ? ask : direct || (ask && (cx.age || 0) <= 120000));
    }
  }
  if (!target || !cue) return false;
  if (![target, ...more].some(x => navTarget(x, floor).ids.size)) return false;     // 클래식 지도에 없는 곳: 도감 카드로 (navLate 가 한마디 덧붙임)
  // 부르지 않고 한 말이어도 "가는 길"로 딱 끝나면 묻는 말로 받음 (navBareAsk: "국내성에서 자호굴 가는 길"·"해파리장군굴 가는 길", 안내문 예시)
  return navOut(out, target, floor, origin, opt, ask || navBareAsk(t), more, null, ofl);
}
function navOut(out, e, floor, origin, opt, accept, more, here, ofl) {      // here: 게임 화면에서 읽은 지금 맵 번호들 (따라가기). ofl: 말한 출발지의 층
  const tg = navTarget(e, floor), alts = [[e, navTarget(e, floor)]];
  for (const x of more || []) if (x !== e && !(x.type === 'npc' && /수호상$/.test(x.name))) {      // 마을마다 있는 굴 ("사슴굴"), 이름이 비슷한 여러 곳 ("주막"): 가장 가까운 곳. 굴 이름이 든 수호상(마을에 섬)은 빼기
    const t2 = navTarget(x, floor);
    if (t2.ids.size) { alts.push([x, t2]); t2.ids.forEach(i => tg.ids.add(i)); }
  }
  out.kind = 'nav'; out.e = e; out.target = tg; out.origin = origin || null; out.route = null;
  if (tg.ids.size) {
    if (here) {
      const st = here.filter(i => !tg.ids.has(i));
      out.route = navRouteHere(st, tg.ids, opt.at, opt.noOut) || (st.length ? navTpRoute(st, tg.ids, opt.nation) : null);      // 걸어서 못 가면 비서로 먼저 옮기는 길. opt.at: 지금 자리. 건물·굴 안이면 비영사천문으로 바깥에 나가는 길도 견줌
    }
    else if (origin) {          // "가릉도에서 일본 가는 길": 걸어서 못 가면 따라가기와 같이 비서로 먼저 (주막에 닿은 뒤 배까지)
      let st = ofl ? [...navTarget(origin, ofl).ids] : [];          // "화산굴 3층인데": 그 층에서
      if (!st.length) st = [...navTarget(origin).ids];
      const st2 = st.filter(i => !tg.ids.has(i));
      out.route = navRouteHere(st, tg.ids, null, null) || (st2.length ? navTpRoute(st2, tg.ids, opt.nation) : null);
    }
    else {
      out.route = navRoute(navCaps(opt.nation).filter(i => !tg.ids.has(i)), tg.ids)
        || navRoute(NAV.hubs.filter(i => NAV.maps[i].dg && !tg.ids.has(i)), tg.ids)      // 도성에서 이어지지 않는 곳(중국 등)은 가장 가까운 마을에서 (도감에 있는 마을 먼저)
        || navRoute(NAV.hubs.filter(i => !tg.ids.has(i)), tg.ids);
    }
  }
  const R = out.route;
  out.tpHint = opt.noHint ? null : R ? (R.tp ? null : navTpHint(R, tg.ids, opt.nation)) : tg.ids.size ? (navTpOpts(tg.ids, opt.nation).map(navTpPack)[0] || null) : null;
  if (R) {
    // 실제로 닿은 곳으로 이름을 맞춤 (국내성에서 "사슴굴" → 국내사슴굴)
    const hit = alts.find(([, t2]) => t2.ids.has(R.to));
    if (hit && hit[0] !== e) { out.e = hit[0]; Object.assign(tg, { label: hit[1].label, npc: hit[1].npc, floor: hit[1].floor, names: hit[1].names }); }
    // NPC가 여러 맵에 있으면 길이 닿은 맵의 자리
    const locs = out.e.type === 'npc' ? out.e.ref.loc || [] : [], at = navNorm(NAV.maps[R.to].n), l = locs.find(v => navNorm(v[0]) === at);
    if (l) tg.npc = { name: out.e.name, map: l[0], x: l[1], y: l[2] };
  }
  out.nav = { e: out.e, floor: tg.floor, origin: origin || null, more: alts.length > 1 ? alts.map(a => a[0]) : null };
  out.accept = !!accept; out.score = 100;
  return true;
}
// "(39, 26)으로" / "(12, 7)로": 숫자 끝소리에 맞춘 "으로/로" (ㄹ 받침 1·7·8 은 "로")
const roOf = w => {
  const s = String(w), ch = s.replace(/\)$/, '').slice(-1), c = ch.charCodeAt(0) - 0xAC00;
  if (c >= 0 && c < 11172) { const j = c % 28; return s + (j === 0 || j === 8 ? '로' : '으로'); }
  if (/\d/.test(ch)) { const n = +(/(\d+)\)?$/.exec(s) || [0, 0])[1]; return s + ((n % 10 === 0 || [3, 6].includes(n % 10)) ? '으로' : '로'); }
  return s + '로';
};
J.navRo = roOf;
const xy = (x, y) => `(${x}, ${y})`;
// 말로 읽을 이름: 굴의 층은 "문어장군굴 1층" ("문어장군굴01"을 "영일"로 읽지 않게), 같은 굴 안에서 옮기면 "2층"
const NAV_DUN = /(굴|동|집|흉가|탑|미궁|소굴|던전|지하|감옥|유적)$/;
const navSayName = n => { const m = /^(.*?)\s*(\d+)\s*(층)?$/.exec(n); return m && (m[3] || NAV_DUN.test(m[1])) ? `${m[1]} ${+m[2]}층` : n; };
const navSpoken = i => navSayName(J.navName(i));
const navHop = (a, b) => { const na = J.navName(a), nb = J.navName(b), sb = navSpoken(b); return a >= 0 && baseOf(na) === baseOf(nb) && / \d+층$/.test(sb) ? sb.replace(/^.* (\d+층)$/, '$1') : sb; };
J.navSpoken = navSpoken; J.navHop = navHop; J.navSayName = navSayName;
// 화면에 놓을 것: 이 굴의 층 번호들 ("10층까지" 칩), 출발해 볼 다른 마을
J.navFloors = e => e && e.type === 'area' ? [...new Set((e.ref.names || []).map(n => { const m = /(\d+)\s*층?$/.exec(n); return m ? +m[1] : 0; }).filter(Boolean))].sort((a, b) => a - b) : [];
// 출발해 볼 마을: 도감에 있는 마을만, 말하는 이름으로 ("고구려평양성" → 평양성). 신국내성중앙궁처럼 도감에 없는 곳은 뺌
J.navTowns = () => NAV.hubs.filter(i => NAV.maps[i].dg).map(i => townSay(J.navName(i)));
/* ---------- 따라가기 (2026-12-15): 게임 화면에서 읽은 지금 맵 이름·좌표로 길을 따라 안내 ----------
   맵 이름은 화면 위쪽 이름 띠를 글자 인식으로, 좌표는 상태창 맨 아래 줄 숫자를 읽은 것 (자비스 서버가 읽어 줌) */
const navReadKey = s => navNorm(String(s || '').replace(/[^가-힣0-9A-Za-z\-]/g, ''));
// 리파인 화면 이름 "부여성진입로"는 클래식 "부여진입로" (2026-12-16 화면에서 읽음): 그대로 없으면 마을 이름 끝의 "성"을 뺀 이름으로도
function navExact(k) {
  for (const v of [k, k.replace(/층$/, ''), k.replace(/-/g, ''), k.replace(/^(부여|국내|졸본|평양)성(?=.)/, '$1')]) {
    const ids = NAV.byNorm.get(v);
    if (ids && ids.length) return ids.slice();
  }
  return [];
}
// 화면에서 읽은 이름이 그대로 맵 이름인지 (아니면 글자를 잘못 읽어 비슷한 맵으로 맞춘 것)
J.navExact = name => { const k = navReadKey(name); return k.length >= 2 && navExact(k).length > 0; };
// 읽은 맵 이름 → 맵 번호들. on: 지금 길 위의 맵 번호 Set (이름이 같은 맵이 여럿이면 길 위의 것, 글자를 한둘 잘못 읽었으면 길 위의 맵과 견줌)
J.navWhere = (name, on, at) => {
  const k = navReadKey(name);
  if (k.length < 2) return [];
  const ex = navExact(k);
  if (ex.length) { const p = on ? ex.filter(i => on.has(i)) : []; return p.length ? p : ex; }
  if (on && k.length >= 3) {      // "난파션3-1" → 난파선3-1 처럼 길 위의 맵 이름과 자모 한두 개 차이
    const jk = jamo(k), max = k.length >= 5 ? 2 : 1;
    let best = -1, bd = max + 1, tie = false;
    for (const i of on) for (const nm of new Set([NAV.maps[i].n, NAV.maps[i].dg].filter(Boolean))) {
      const d = editDist(jk, jamo(navNorm(nm)), max);
      if (d < bd) { bd = d; best = i; tie = false; } else if (d === bd && i !== best) tie = true;
    }
    if (best >= 0 && bd <= max && !tie) return [best];
  }
  return navNear1(k, at);
};
/* 화면 글자를 자모 하나 틀리게 읽은 이름 ("장안성"을 계속 "장만성"으로, 2026-12-16 "장안성에서 선비족 가는 방법을 물어봤는데 … 국내성으로 이동한 다음에
   세계지도로 가라고 하네"): 길 위에 없는 맵이어도, 글자 수가 같고 숫자·기호(층, 1-1)가 똑같고 한글이 자모 하나만 다른 맵 이름이 하나뿐이면 그 맵.
   - 둘 이상이면 모름. 리파인에만 있는 맵 이름(도감에 있음)을 그대로 읽은 것은 바꾸지 않음
   - at = [x, y]: 지금 좌표가 그 맵 크기 안에 들어야 함 (리파인에서 크기가 바뀐 맵은 따지지 않음)
   - 같은 이름을 1초마다 다시 읽으므로 후보를 기억해 둠 */
function navNear1(k, at) {
  const hk = k.replace(/[^가-힣]/g, ''), tail = k.replace(/[가-힣]/g, '');
  if (hk.length < 3 || NAV.dgOnly.has(k)) return [];
  const N = NAV.near || (NAV.near = { by: new Map(), memo: new Map() });
  let hits = N.memo.get(k);
  if (!hits) {
    if (!N.by.size)          // 글자 수·숫자 꼴로 나눈 이름표 (처음 한 번)
      for (const [nm, ids] of NAV.byNorm) {
        const h = nm.replace(/[^가-힣]/g, ''), key = nm.length + '|' + nm.replace(/[가-힣]/g, '');
        if (h.length >= 3) (N.by.get(key) || N.by.set(key, []).get(key)).push([jamo(h), ids]);
      }
    const jk = jamo(hk), m = new Map();
    for (const [jh, ids] of N.by.get(k.length + '|' + tail) || []) if (editDist(jk, jh, 1) <= 1) m.set(ids.join(','), ids);
    hits = [...m.values()];
    if (N.memo.size > 300) N.memo.clear();
    N.memo.set(k, hits);
  }
  const fit = ids => !at || !(at[0] >= 0) || ids.some(i => { const M = NAV.maps[i]; return M.look === -1 || !M.w || (at[0] < M.w && at[1] < M.h); });
  const ok = hits.filter(fit);
  return ok.length === 1 ? ok[0].slice() : [];
}
/* ---------- 걸어 다니며 배운 문 (2026-12-16 "이게 계속 안되고": 가릉도 일대는 지도 DB에 문 자료가 없음) ----------
   ui.js 가 게임 화면에서 맵 이름이 바뀌는 순간의 "앞 맵 마지막 자리 → 새 맵 첫 자리"를 이 PC 안에 적어 둔 것을 받아 길에 붙인다.
   d = { a, ax, ay, b, bx, by, n }: a 맵 (ax, ay) 근처에서 b 맵 (bx, by)로 넘어감, n 번 봄. 자리는 1초마다 읽은 것이라 한두 칸 다를 수 있다.
   - 마을(hub)로 넘어간 것은 귀환·죽음일 수 있어 두 번 본 것만 쓴다
   - 이름이 같은 맵이 여럿이면(어느 것인지 모름) 쓰지 않는다
   - 반대로 넘어가는 것을 아직 못 봤으면 들어온 자리에서 되돌아간다고 보고(대부분의 문이 그렇다) 조금 비싸게 셈 (lf 2) */
let navLrn = { add: [], back: [] };
const navOneId = name => { const ids = J.navWhere(name); return ids.length === 1 ? ids[0] : -1; };
J.navLearn = list => {
  for (const [m, e] of navLrn.add) { const k = m.out ? m.out.indexOf(e) : -1; if (k >= 0) m.out.splice(k, 1); if (m.lnull && m.out && !m.out.length) m.out = null; }
  for (const key of navLrn.back) NAV.back.delete(key);
  navLrn = { add: [], back: [] };
  if (!NAV.ok || !Array.isArray(list)) return 0;
  const M = NAV.maps, has = (i, to) => !!(M[i].out && M[i].out.some(e => e[2] === to && !(e[3] >= 3)));      // 수호상 자리(3)·건물 아래 문(5)·확인 안 된 바닷길(6)은 배운 문으로 바꿔 씀
  const put = (i, e) => { const m = M[i]; if (!m.out) { m.out = []; m.lnull = true; } m.out.push(e); navLrn.add.push([m, e]); };
  const back = (i, to, x, y) => { const key = i + '>' + to; if (!NAV.back.has(key)) { NAV.back.set(key, [x, y]); navLrn.back.push(key); } };
  const used = [], idOf = (i, n) => Number.isInteger(i) && M[i] && M[i].n === n ? i : navOneId(n);
  // 같은 두 맵 사이의 기록이 여럿이면(처음 것이 늦게 읽혀 자리가 틀렸던 때 등) 넘어가는 순간에 가장 가깝게 읽은 것, 그다음 여러 번 본 것을 씀
  list = list.slice().sort((p, q) => (p && q ? (p.dt || 9e9) - (q.dt || 9e9) || (q.n || 1) - (p.n || 1) : 0));
  for (const d of list) {
    if (!d || !d.a || !d.b || J.navCabin(d.a) || J.navCabin(d.b)) continue;          // 배 안(배선실)을 드나든 것은 문이 아님 (배는 lf 7로 따로)
    const a = idOf(d.ai, d.a), b = idOf(d.bi, d.b);
    if (a < 0 || b < 0 || a === b || !(d.ax >= 0 && d.bx >= 0)) continue;
    if (M[b].hub && !(d.n >= 2)) continue;
    if (has(a, b)) continue;                 // 지도 자료에 있거나 이미 붙인 문
    put(a, [d.ax, d.ay, b, 1]); back(a, b, d.ax, d.ay); back(b, a, d.bx, d.by); used.push([a, b, d]);
  }
  for (const [a, b, d] of used) if (!M[a].hub && !M[b].hub && !has(b, a)) put(b, [d.bx, d.by, a, 2]);
  navRev = null; navIn = null;
  return used.length;
};
// 이 맵과 이어진 맵들 (나가는 문·들어오는 문): 읽은 맵 이름이 여럿에 맞을 때 앞 맵과 이어진 것을 고르는 데 씀
let navRev = null;
/* 비영사천문으로 바깥 맵 (2026-12-16 "성내 주막이나 사냥터 그런 곳에 있을 때는 무조건 걸어서 나가라고 하는데 이거 그냥 비영사천문 쓰는 게 빠르거든?
   … 폭염도 화산굴에 있어 근데 진시황릉을 가려고 해. 그러면 화산굴에서 걸어서 나오는 게 아니라 그 바깥 맵이 뭔지 분석하고 길을 알려줘야지"):
   건물(주막·상점)이나 굴(층으로 된 사냥터) 안에서 비영사천문을 쓰면 그 바깥 맵으로 나간다 (도감: 목적지는 맵마다 정해진 구역.
   건물 안에서는 그 마을 가장자리로 — 백이의상점 → 국내성, 굴 안에서는 굴 밖으로 — 이용자 답변. 십이지 유적 안 왕굴에서는 안 됨).
   - 덩어리: 층 번호와 "입구"를 뗀 이름이 같고 문으로 이어진 맵들 (폭염도화산굴1~10, 진시황릉입구·진시황릉1~15). 같은 이름의 굴이 여러 지방에 따로 있으면 따로
   - 바깥 맵: 덩어리 밖에서, 맵 안쪽(가장자리에서 3칸 넘게 들어온 자리)의 문으로 그 덩어리에 들어오는 더 큰 맵 (폭염도 (92, 122) → 화산굴1, 장안성 → 장안성주막).
     여럿이면 가장 낮은 층(입구)으로 들어오는 것. 가장자리 문으로만 이어진 곳(들판, 선비족 같은 곳)은 바깥 맵이 없음: 그 맵 안에서 비영사천문 (J.navSky)
   - 어디에 내리는지는 모르니 바깥 맵의 네 가장자리 가운데에 내린다고 보고 가장 빠른 방향을 고름. 나간 뒤에는 읽은 자리에서 다시 안내 */
// 마을로 보는 시설 (안쪽 맵 이름 줄기에 들어 있으면): 주막·상점·성황당 같은 것. 굴 입구만 여럿인 사냥 맵(가릉도·폭염도·용궁·용의계곡)은 마을이 아님 (2026-12-16 전체 점검)
//   12지신의유적은 시설이 없어도 공지("비영사천문으로 동쪽에 도착하는 자리를 맵 안쪽으로")대로 마을, 이름이 "○○마을"·"○○부락"인 곳(세시마을·온달마을)도 마을
const NAV_FAC = /주막|왈숙|연실|성황|상점|대장간|푸줏간|포목상|갑옷점|잡화점|영혼사|수련원|예식장|무한/, NAV_TOWN_OK = /^(PK)?12지신의유적$|마을\d*$|부락\d*$/;
const NAV_OUTSKY = 10, navCx = n => String(n).replace(/(\d+(-\d+)*|\d+층)$/, '').replace(/입구$/, '');
let navIn = null;
function navInInit() {
  const M = NAV.maps, n = M.length, key = M.map(m => navCx(m.n)), up = new Int32Array(n).map((_, i) => i);
  const find = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  const real = lf => lf !== 4 && lf !== 6 && lf !== 7 && lf !== 8;          // 비서·확인 안 된 바닷길·배·짐작한 문은 빼고
  for (const m of M) if (m.n !== NAV_WORLD) for (const e of m.out || []) if (M[e[2]] && real(e[3]) && key[e[2]] === key[m.i]) up[find(m.i)] = find(e[2]);
  const comp = new Int32Array(n).map((_, i) => find(i)), big = new Map(), par = new Map();
  for (const m of M) big.set(comp[m.i], Math.max(big.get(comp[m.i]) || 0, m.w * m.h));
  for (const P of M) {
    if (P.n === NAV_WORLD || !(P.w > 0) || !(P.h > 0)) continue;
    for (const [x, y, b, lf] of P.out || []) {
      const B = M[b];
      if (!B || !real(lf) || x < 0 || comp[b] === comp[P.i] || key[b] === key[P.i]) continue;
      if (x < 3 || y < 3 || x > P.w - 4 || y > P.h - 4) continue;          // 가장자리 문: 들판처럼 이어진 곳
      if (big.get(comp[b]) >= P.w * P.h) continue;                         // 바깥 맵이 더 커야
      const core = key[b].replace(/^(고구려|부여|국내성|부여성|국내|신국내|신부여|신고구려)/, '');
      if (core.length >= 2 && P.n.includes(core)) continue;               // 같은 굴의 더 깊은 곳 (쥐굴지하000 → 고구려쥐굴4): 바깥이 아님
      if (/지방$/.test(key[b])) continue;                                  // "○○지방"은 넓은 사냥 들판 (그 안에서 비영사천문)
      const f = +((/(\d+)$/.exec(B.n) || [0, 0])[1]), cur = par.get(comp[b]);
      if (!cur || f < cur.f || (f === cur.f && P.w * P.h > cur.s)) par.set(comp[b], { p: P.i, f, s: P.w * P.h });
    }
  }
  // 문 자료가 없는 층(폭염도화산굴2~10은 클래식 자료에 문이 하나도 없음): 이름 줄기가 같은 덩어리 가운데 바깥 맵이 있는 것에 붙임.
  // 그런 덩어리가 여럿이면(같은 이름의 굴이 여러 지방에) 도감에서 같은 지역(b)인 것 하나일 때만
  const reg = new Map();
  for (const dm of (D.W && D.W.maps) || []) for (const i of NAV.byNorm.get(navNorm(dm.n)) || []) if (!reg.has(i)) reg.set(i, dm.b || '');
  const byKey = new Map();
  for (const m of M) { const c = comp[m.i]; if (par.has(c)) { const k = key[m.i], L = byKey.get(k) || byKey.set(k, new Map()).get(k); L.set(c, reg.get(m.i) || L.get(c) || ''); } }
  for (const m of M) {
    const c = comp[m.i], L = byKey.get(key[m.i]);
    if (par.has(c) || !L || m.hub || (m.out && m.out.length)) continue;
    const cand = L.size === 1 ? [...L.keys()] : [...L].filter(([, b]) => b && b === reg.get(m.i)).map(([c2]) => c2);
    if (cand.length === 1) comp[m.i] = cand[0];
  }
  const outer = new Int32Array(n).fill(-1);
  for (const m of M) { const q = par.get(comp[m.i]); if (q && !m.hub && q.p !== m.i) outer[m.i] = q.p; }
  // 마을: 비영사천문을 쓰면 그 맵 안 동서남북 가장자리로 가는 곳. 큰 마을(hub)과 건물·굴 입구가 두 곳 넘게 있는 맵
  //   (장안성·낙양성, 신국내성·신부여성 구역 — 공지 "성 구역과 시설에서 비영사천문을 사용하면 같은 맵의 동서남북 가장자리로", 12지신의유적 — 공지 "동쪽에 도착하는 자리를 맵 안쪽으로")
  //   굴 여러 개가 같은 이름(한 굴이 문 없이 나뉜 것)이면 하나로 셈: 신고구려여우지방1처럼 굴 하나만 있는 사냥 들판은 마을이 아님.
  //   그 가운데 주막·상점·성황당 같은 시설(NAV_FAC)이 하나라도 있어야 마을: 가릉도·폭염도·용궁처럼 굴 입구만 여럿인 곳은 마을이 아님 (2026-12-16 전체 점검)
  const town = new Uint8Array(n), ins = new Map();
  for (const m of M) if (m.hub || NAV_TOWN_OK.test(m.n)) town[m.i] = 1;
  for (const [c, q] of par) (ins.get(q.p) || ins.set(q.p, new Set()).get(q.p)).add(key[c]);
  for (const [p, s] of ins) if (s.size >= 2 && [...s].some(k => NAV_FAC.test(k))) town[p] = 1;
  // 마을 옆 들판: 비영사천문을 쓰면 그 마을 가장자리로 감 (2026-12-16 "서쪽해안가에서는 비영사천문 쓰면 다시 해당 성으로 가지는데", 이때까지는 같은 맵 안으로 권했음.
  //   공지: 신극지방 → 북극마을 가장자리, 도삭산 100층 단위 사냥터 → 아래 마을). 마을도 건물·굴 안도 아닌 맵 덩어리가 문으로 이어진 마을이 하나뿐일 때만.
  //   둘 넘게 이어진 곳(마을 사이 통로·선착장)과 마을과 떨어진 들판은 어디로 가는지 몰라 비영사천문을 권하지 않음 (써 보면 배움: J.navSkyLearn)
  const fld = new Uint8Array(n), near = new Map(), tc = new Set();
  for (const m of M) if (town[m.i]) tc.add(comp[m.i]);
  const link = (f, t) => { if (town[t] && !town[f] && outer[f] < 0) { const c = comp[f], s = near.get(c) || near.set(c, new Set()).get(c); s.add(t); } };
  for (const m of M) if (m.n !== NAV_WORLD) for (const e of m.out || []) if (M[e[2]] && M[e[2]].n !== NAV_WORLD && real(e[3])) { link(m.i, e[2]); link(e[2], m.i); }
  for (const m of M) {
    if (town[m.i] || outer[m.i] >= 0 || m.n === NAV_WORLD || tc.has(comp[m.i]) || /선착장/.test(m.n)) continue;          // 선착장은 어느 마을로 가는지 몰라 뺌 (써 보면 배움)
    const s = near.get(comp[m.i]);
    if (s && s.size === 1) { outer[m.i] = [...s][0]; fld[m.i] = 1; }
  }
  navIn = { comp, outer, town, fld }; navSkyC = null;
}
// 써 본 비영사천문 (화면에서 배움): 맵 이름 → 내린 맵 이름 ('' 이면 그 맵 안에서만 옮겨짐). 짐작보다 먼저 씀
let navSkyL = new Map(), navSkyC = null;
J.navSkyLearn = list => { navSkyL = new Map((Array.isArray(list) ? list : []).filter(e => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'string')); navSkyC = null; return navSkyL.size; };
// 이 맵에서 배운 값. 없으면 같은 덩어리(같은 굴의 다른 층, 한고개1~5 같은 이어진 들판)에서 배운 것 가운데 나중 것. undefined = 배운 것 없음
const navSkyGot = i => {
  const L = navSkyL.get(NAV.maps[i].n);
  if (L !== undefined || !navSkyL.size) return L;
  if (!navIn) navInInit();
  if (!navSkyC) { navSkyC = new Map(); for (const [nm, t] of navSkyL) for (const j of NAV.byNorm.get(navNorm(nm)) || []) navSkyC.set(navIn.comp[j], t); }
  return navSkyC.get(navIn.comp[i]);
};
const navSkyTo = (i, name) => {          // 배운 이름 → 맵 번호 (같은 이름이 여럿이면 이 맵과 이어진 것, 짐작한 바깥 맵)
  const ids = NAV.byNorm.get(navNorm(name)) || [];
  if (ids.length <= 1) return ids.length ? ids[0] : -1;
  const nb = J.navNear(i), o = navIn ? navIn.outer[i] : -1;
  return ids.find(j => j === o) ?? ids.find(j => nb.has(j)) ?? ids[0];
};
const navOuterOf = i => {
  if (!NAV.ok || !NAV.maps[i]) return -1;
  if (!navIn) navInInit();
  if (NAV_SKY_NO.test(NAV.maps[i].n)) return -1;
  const L = navSkyGot(i);
  if (L !== undefined) { if (!L) return -1; const t = navSkyTo(i, L); if (t >= 0 && t !== i) return t; }
  return navIn.outer[i];
};
// 건물·굴 안에서 바깥으로 "나가는" 것인지 (아니면 들판에서 마을로 "돌아가는" 것): 말을 고르는 데만 씀
const navSkyIn = i => { if (!navIn) navInInit(); return navIn.outer[i] >= 0 && !navIn.fld[i]; };
J.navSkyIn = navSkyIn;
J.navTown = i => { if (!navIn) navInInit(); return !!(navIn.town[i]); };          // 비영사천문을 쓰면 그 맵 안 가장자리로 가는 마을
J.navSkyOk = i => !!(NAV.maps[i] && NAV.maps[i].n !== NAV_WORLD && !NAV_SKY_NO.test(NAV.maps[i].n));
// (x, y) 에서 a → b 문까지 가장 가까운 칸 수 (문이 없으면 Infinity): 비영사천문으로 옮긴 것인지 문으로 걸어 넘어간 것인지 가름
J.navDoorDist = (a, b, x, y) => {
  let d = Infinity;
  for (const e of (NAV.maps[a] && NAV.maps[a].out) || []) if (e[2] === b && e[0] >= 0) d = Math.min(d, Math.max(Math.abs(e[0] - x), Math.abs(e[1] - y)));
  return d;
};
const navSameCx = (a, b) => { if (!navIn) navInInit(); return navIn.comp[a] === navIn.comp[b]; };
J.navOuter = navOuterOf;
J.navSameCx = navSameCx;
// 바깥 맵에 내릴 자리: 네 가장자리 가운데 [방향, x, y, 화살표 각도]
const navEdges = m => [['북', Math.round(m.w / 2), 1, -90], ['남', Math.round(m.w / 2), m.h - 2, 90], ['서', 1, Math.round(m.h / 2), 180], ['동', m.w - 2, Math.round(m.h / 2), 0]];
/* 지금 맵에서 갈 곳까지: 걸어서 가는 길과, 건물·굴 안이면 비영사천문으로 바깥 맵에 나가서 가는 길 가운데 빠른 것.
   비영사천문 단계는 [지금 맵, -1, -1, 바깥 맵, 9, 방향, 화살표 각도]. 같은 굴의 다른 층으로 가는 길이면 나가지 않음.
   noOut: 비영사천문을 써 봤더니 그 맵 안에서만 옮겨진 맵 (거기서는 바깥으로 나간다고 보지 않음) */
function navRouteHere(st, to, sp, noOut) {
  let best = navRoute(st, to, sp);
  const tos = [...to], memo = new Map();
  for (const a of st) {
    const o = navOuterOf(a);
    if (o < 0 || (noOut && noOut.has(a)) || tos.some(t => navSameCx(a, t))) continue;
    let rs = memo.get(o);
    if (!rs) memo.set(o, rs = navEdges(NAV.maps[o]).map(([dir, x, y, ang]) => [dir, ang, to.has(o) ? { from: o, to: o, steps: [], cost: 0 } : navRoute([o], to, [x, y])]));
    for (const [dir, ang, r] of rs) {
      if (!r) continue;
      const c = r.cost + NAV_OUTSKY;
      if (!best || c < best.cost) best = Object.assign({}, r, { from: a, steps: [[a, -1, -1, o, 9, dir, ang], ...r.steps], cost: c, outSky: true });
    }
  }
  return best;
}
// a → b 로 옮긴 것이 비영사천문으로 바깥 맵에 나간 것인가 (문으로 배우지 않음): b 가 a 의 바깥 맵이고, 내린 자리가 b 에서 a 쪽 덩어리로 들어가는 문들과 멂
J.navSkyJump = (a, b, bx, by) => {
  if (navOuterOf(a) !== b || !(bx >= 0)) return false;
  const doors = (NAV.maps[b].out || []).filter(e => e[0] >= 0 && NAV.maps[e[2]] && navSameCx(e[2], a));
  return doors.length > 0 && doors.every(e => Math.abs(e[0] - bx) + Math.abs(e[1] - by) > 8);
};
J.navNear = i => {
  const M = NAV.maps, s = new Set();
  if (!NAV.ok || !M[i]) return s;
  if (!navRev) { navRev = new Map(); M.forEach((m, j) => { for (const e of m.out || []) { let r = navRev.get(e[2]); if (!r) navRev.set(e[2], r = new Set()); r.add(j); } }); }
  for (const j of navRev.get(i) || []) s.add(j);
  for (const e of M[i].out || []) s.add(e[2]);
  return s;
};
// 갈 곳 맵들에 문 자료가 하나도 없음 (가릉도 일대처럼 지도 DB에 포탈이 없는 곳)
J.navBlind = r => !!(r && r.target && r.target.ids.size && [...r.target.ids].every(i => !(NAV.maps[i] && NAV.maps[i].out)));
// 지도 자료(배운 것 말고)에 a 에서 b 로 가는 문이 있는가 / 이 맵의 문 자료가 있는가
J.navHasDoor = (a, b) => !!(NAV.maps[a] && NAV.maps[a].out && NAV.maps[a].out.some(e => e[2] === b && !e[3]));
J.navKnown = i => !!(NAV.maps[i] && NAV.maps[i].out && NAV.maps[i].out.some(e => !e[3]));
J.navLearnUsed = () => navLrn.add.filter(([, e]) => e[3] === 1).length;
// 길 위의 맵 번호 Set (갈 곳 포함)
J.navOnRoute = r => { const s = new Set(r.target.ids); if (r.route) { s.add(r.route.from); for (const st of r.route.steps) { s.add(st[0]); s.add(st[3]); } } return s; };
// 지금 맵 → 길의 몇 번째 단계인지. { done } 도착 · { k } 그 단계의 맵에 있음 · { off } 길 밖
J.navAt = (r, ids) => {
  const hit = ids.find(i => r.target.ids.has(i));
  if (hit != null) return { done: true, at: hit };
  const S = r.route ? r.route.steps : [];
  for (let k = S.length - 1; k >= 0; k--) if (ids.includes(S[k][0])) return { k, at: S[k][0] };
  return { off: true };
};
// 지금 맵(들)에서 다시 찾은 길 → 새 결과 (카드·말은 "지금 있는 ○○에서")
J.navFromHere = (r, ids, opt) => {
  const st = ids.filter(i => NAV.maps[i] && (NAV.maps[i].out || navOuterOf(i) >= 0));          // 문 자료가 없는 굴이어도 비영사천문으로 바깥에 나갈 수 있으면
  if (!st.length || !r.nav) return null;
  const out = { raw: r.raw, text: r.text, woke: r.woke, kind: 'none', accept: true, I: r.I || {} };
  navOut(out, r.nav.e, r.nav.floor, null, opt || {}, true, r.nav.more, st);
  if (!out.route) return null;
  out.here = out.route.from;
  return out;
};
// "오른쪽으로 5칸, 위로 3칸" (x 는 오른쪽, y 는 아래쪽으로 커짐)
const navDir = (dx, dy, short) => {
  const p = [];
  if (dx) p.push(short ? `${dx > 0 ? '오른쪽' : '왼쪽'} ${Math.abs(dx)}` : `${dx > 0 ? '오른쪽' : '왼쪽'}으로 ${Math.abs(dx)}칸`);
  if (dy) p.push(short ? `${dy > 0 ? '아래' : '위'} ${Math.abs(dy)}` : `${dy > 0 ? '아래' : '위'}로 ${Math.abs(dy)}칸`);
  return p.join(short ? ' · ' : ', ');
};
J.navDir = navDir;
/* 비영사천문 (2026-12-16 "좌표가 북쪽에 가까우면 비영사천문 쓰라는 안내까지", 이어서 "도착구역을 왜 구별해. 그냥 좌표 방식에 따라서 어느 쪽이
   네 방향 중에 가까운지 확인하고 비영사천문 쓰고 갱신되는 좌표로 다시 알려주면 되지"):
   다음 문이 맵의 북·남·서·동 끝 가운데 가장 가까운 쪽을 고르고, 지금 자리가 그 끝에서 문보다 NAV_SKY칸 넘게 멀면 그 방향으로 비영사천문.
   어디에 내리는지는 따지지 않음: 쓰고 나서 읽은 새 좌표로 다시 안내함. 공지에 못 쓴다고 나온 도삭산 통로(층)·튜토리얼·남북 맵만 뺌 */
const NAV_SKY = 25, NAV_SKY_NO = /^도삭산\d|튜토리얼|남북|왕굴|^(주작|백호|청룡|현무)(성|의|지하)/;          // 왕굴: 십이지 유적 안 왕굴에서는 비영사천문이 안 됨 (이용자 답변)
// 신수성(주작·백호·청룡·현무성) 본성과 성 안 맵: 공지 "그 성의 동서남북으로 이동" — 본성은 지도 자료에 문이 없어 이어서 안내할 수 없으니 권하지 않음
J.navSky = (a, px, py, x, y) => {
  const m = NAV.maps[a];
  if (!m || m.n === NAV_WORLD || NAV_SKY_NO.test(m.n) || !(m.w > 0) || !(m.h > 0) || px < 0 || py < 0 || x < 0 || y < 0) return null;
  if (navOuterOf(a) >= 0) return null;          // 건물·굴 안·마을 옆 들판: 비영사천문을 쓰면 바깥 맵·마을로 가 버림 (그 길은 navRouteHere 가 따로 견줌)
  if (!navIn.town[a] && navSkyGot(a) !== '') return null;          // 마을이 아닌 곳은 어디로 가는지 몰라 권하지 않음 (써 보고 그 맵 안에서 옮겨진 곳은 권함)
  const W = m.w - 1, H = m.h - 1;
  let best = null;
  for (const [dir, e, pe, ang] of [['북', py, y, -90], ['남', H - py, H - y, 90], ['서', px, x, 180], ['동', W - px, W - x, 0]])
    if (!best || e < best.e || (e === best.e && pe > best.pe)) best = { dir, e, pe, ang };          // 문이 모서리에 있으면(두 끝에서 같은 거리) 지금 자리에서 더 먼 쪽
  return best.pe - best.e > NAV_SKY ? { dir: best.dir, ang: best.ang } : null;
};
const navSkySay = sky => sky ? `비영사천문을 ${sky.dir}쪽으로 쓰면 빨라요. 걸어서는 ` : '';
// 다음 문 안내 (말): "오른쪽으로 5칸, 위로 3칸 가면 국내성 북문이에요". x < 0 이면 좌표를 모름
J.navNext = (r, k, x, y) => {
  const [a, px, py, b, lf] = r.route.steps[k], M = NAV.maps;
  const to = josa(navHop(a, b), '이에요/예요');
  if (M[a].n === NAV_WORLD) return `세계지도에서 ${roOf(navHop(a, b))} 가요.`;
  if (lf === 4) return navTpNow(r.route.tp);
  if (lf === 9) return navSkyIn(a) ? `비영사천문을 ${r.route.steps[k][5]}쪽으로 쓰면 ${roOf(navHop(a, b))} 나가요. 걸어서 나가는 것보다 빨라요. 나가면 거기서 이어서 안내할게요.`
    : `비영사천문을 ${r.route.steps[k][5]}쪽으로 쓰면 ${roOf(navHop(a, b))} 돌아가요. 걸어서 가는 것보다 빨라요. 도착하면 거기서 이어서 안내할게요.`;
  if (lf === 5) return `아래쪽 문으로 나가면 ${to}.`;
  const sh = lf === 7 ? J.navBoard(a, x, y) : null;
  if (sh) {          // 배 타는 쪽: 섬선원까지 가서 말을 걸어 탐 (내린 쪽에서는 아래 보통 안내로 문까지)
    const tk = ` ${josa(sh.ticket, '이/가')} 있어야 해요${sh.buy ? `(${sh.buy})` : ''}.`, off = ` 내려서 ${roOf(xy(px, py))} 가면 ${to}.`;
    if (x < 0 || y < 0) return `${sh.who} ${roOf(xy(sh.x, sh.y))} 가서 말을 걸어 배를 타요.${tk}${off}`;
    const dx = sh.x - x, dy = sh.y - y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) <= 1) return `${josa(sh.who, '이/가')} 바로 옆이에요. 말을 걸어 배를 타요.${tk}${off}`;
    return `${navDir(dx, dy)} 가면 ${josa(sh.who, '이에요/예요')}. 말을 걸어 배를 타요.${tk}`;
  }
  const st = lf === 3 ? NAV.statue.get(a + '>' + b) || '수호상' : '';
  if (st) {          // 수호상 자리: 수호상까지 가서 옆 입구로
    const enter = `옆 입구로 들어가면 ${to}.`;
    if (x < 0 || y < 0) return `${st} ${roOf(xy(px, py))} 가서 ${enter}`;
    const dx = px - x, dy = py - y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) <= 2) return `${josa(st, '이/가')} 바로 옆이에요. 수호상 ${enter}`;
    return `${navSkySay(J.navSky(a, px, py, x, y))}${navDir(dx, dy)} 가면 ${josa(st, '이에요/예요')}. 그 ${enter}`;
  }
  if (x < 0 || y < 0) return `${roOf(xy(px, py))} 가면 ${to}.`;
  const dx = px - x, dy = py - y;
  if (!dx && !dy) return `지금 서 있는 곳이 ${josa(navHop(a, b), '으로/로')} 넘어가는 자리예요.`;
  return `${navSkySay(J.navSky(a, px, py, x, y))}${navDir(dx, dy)} 가면 ${to}.`;
};
// 맵을 옮겼을 때 말: "국내성 북문이에요. 이제 오른쪽으로 5칸 가면 …"
// 비서 단계 말: "장안성비서가 있으면 써서 장안성으로 가요. 없으면 노란비서나 국내성비서로 국내성·부여성 주막에 가요. …"
const navTpNow = tp => !tp ? '' : (tp.home ? `${tp.say}를 써서 ${roOf(tp.town)} 가요.` : `${josa(tp.say, '이/가')} 있으면 써서 ${roOf(tp.town)} 가요.`)
  + (tp.alt ? ` 없으면 ${tp.alt.say}로 ${tp.alt.town}에 가요.` : '') + ' 도착하면 거기서부터 화살표로 안내할게요.';
J.navTpNow = navTpNow;
J.navArrive = (r, k, x, y) => `${josa(navSpoken(r.route.steps[k][0]), '이에요/예요')}. 이제 ${J.navNext(r, k, x, y)}`;
J.navDone = (r, at) => `도착했어요. 여기가 ${josa(at != null && NAV.maps[at] ? navSpoken(at) : r.target.label, '이에요/예요')}.`;
const NAV_BLIND = ' 자비스를 게임 창에 붙여 두고 한 번 걸어서 가 보시면, 맵이 바뀌는 자리를 배워서 다음부터 안내해요.';
function navSay(r) {
  const tg = r.target, R = r.route, nm = J.navName, M = NAV.maps;
  const npcSay = tg.npc ? ` ${josa(tg.npc.name, '은/는')} ${tg.npc.map} ${xy(tg.npc.x, tg.npc.y)}에 있어요.` : '';
  // 세계지도 안에서는 좌표 대신 "세계지도에서 용궁으로" (리파인은 지역을 골라 한 번에 감)
  const door = ([a, x, y, b, lf]) => lf === 3 ? `${NAV.statue.get(a + '>' + b) || '수호상'} ${xy(x, y)} 옆 입구` : lf === 5 ? '아래쪽 문' : xy(x, y);      // 수호상 자리는 "유적수호상 (21, 28) 옆 입구"
  // 배 타는 단계(lf 7): "섬선원 (17, 35)에게 말을 걸어 배를 타고 건너가서 (11, 249)로 가면 고균도선착장"
  const board = st => { const sh = st[4] === 7 && M[st[0]].ship; return sh ? `${sh.who} ${xy(sh.x, sh.y)}에게 말을 걸어 배를 타고 건너가서 ` : ''; };
  const part = st => st[4] === 9 ? `비영사천문을 ${st[5]}쪽으로 쓰면 ${roOf(navHop(st[0], st[3]))} ${navSkyIn(st[0]) ? '나가서' : '돌아가서'}` : M[st[0]].n === NAV_WORLD ? `세계지도에서 ${roOf(navHop(st[0], st[3]))} 가서` : `${board(st)}${roOf(door(st))} 가면 ${navHop(st[0], st[3])}`;
  const end = st => st[4] === 9 ? `비영사천문을 ${st[5]}쪽으로 쓰면 ${roOf(navHop(st[0], st[3]))} ${navSkyIn(st[0]) ? '나가요' : '돌아가요'}` : M[st[0]].n === NAV_WORLD ? `세계지도에서 ${roOf(navHop(st[0], st[3]))} 가요` : `${board(st)}${roOf(door(st))} 가면 ${josa(navHop(st[0], st[3]), '이에요/예요')}`;
  const chain = T => T.length ? `${[...T.slice(0, -1).map(part), end(T[T.length - 1])].join(', ')}` : '';
  // 지나는 큰 곳만 ("12지신의유적·압록강·국경지대·대방성을 지나 복건성까지 가요"): 세계지도·주막·진입로·입구와 출발 마을·갈 곳은 뺌.
  // 번호만 다른 맵이 여럿이면 하나로 ("고균도-가릉도해변1·2·3…" → 고균도-가릉도해변)
  const gist = (T, skip) => {
    const ns0 = [...new Set(T.map(t => t[3]).filter(b => M[b].n !== NAV_WORLD && !tg.ids.has(b)).map(navSpoken))].filter(n => !/주막|진입로|입구$/.test(n) && !(skip && skip.includes(n)));
    const base = n => n.replace(/\s*\d+층?$/, ''), cnt = new Map();
    for (const n of ns0) cnt.set(base(n), (cnt.get(base(n)) || 0) + 1);
    const ns = [...new Set(ns0.map(n => cnt.get(base(n)) > 1 ? base(n) : n))];
    return ns.length ? `${ns.slice(0, 5).join('·')}${ns.length > 5 ? ' 등' : ''}${josa(ns.length > 5 ? '등' : ns[Math.min(4, ns.length - 1)], '을/를').slice(-1)} 지나 ${tg.label}까지 가요` : `${tg.label}까지 가요`;
  };
  const flags = Q => (Q.odd ? ' 리파인에서 모양이 바뀐 맵을 지나서 좌표가 조금 다를 수 있어요.' : '') + (Q.learned ? ' 걸어 다니며 배운 문이 들어 있어서 좌표가 몇 칸 다를 수 있어요.' : '')
    + (Q.statue ? ' 지도 자료에 문이 없어서 입구를 지키는 수호상 자리로 안내해요. 입구는 수호상 한두 칸 옆이에요.' : '') + (Q.sea ? ' 리파인에서 확인되지 않은 클래식 바닷길(용궁·상해)이 들어 있어요.' : '')
    + (Q.guess ? ` 지도 자료에 없어서 공략과 짐작으로 넣은 문(${guessOf(Q)})이 들어 있어 자리가 다를 수 있어요.` : '');
  // 공략·짐작으로 넣은 문(lf 8)이 있는 곳: 번호만 다른 맵 사이면 그 이름 하나 ("고균도-가릉도해변"), 아니면 "가릉도의 폭염도 입구"
  const guessOf = Q => [...new Set(Q.steps.filter(s => s[4] === 8).map(s => {
    const a = navSpoken(s[0]), b = navSpoken(s[3]), ba = a.replace(/\d+$/, '');
    return ba === b.replace(/\d+$/, '') ? ba : `${a}의 ${b} 입구`;
  }))].join('·');
  // 길에 배가 있으면 승선권 (told: 섬선원 이야기를 이미 했는지)
  const shipSay = (T, told) => {
    const st = T.find(s => s[4] === 7), sh = st && M[st[0]].ship;
    if (!sh) return '';
    const tk = `${josa(sh.ticket, '이/가')} 있어야 해요${sh.buy ? `(${sh.buy})` : ''}.`;
    return told ? ` 배를 타려면 ${tk}` : ` 가는 길에 ${navSpoken(st[0])}에서 ${sh.who} ${xy(sh.x, sh.y)}에게 말을 걸어 배를 타요. ${tk}`;
  };
  // 비서가 있으면 이렇게 (걸어서 가는 길이 길거나 없을 때 덧붙임)
  const hint = (h, more) => h ? ` ${josa(h.say, '이/가')} 있으면 ${h.steps.length ? `${h.home ? `${h.town}에` : roOf(h.town)} 가서 ${h.steps.length <= 3 ? chain(h.steps) : gist(h.steps)}` : `바로 ${roOf(h.town)} 가요`}.${shipSay(h.steps, h.steps.length <= 3)}${more || ''}` : '';
  if (!tg.ids.size) {
    const why = r.e.type === 'npc' && tg.npc ? `${josa(tg.npc.name, '은/는')} ${tg.npc.map} ${xy(tg.npc.x, tg.npc.y)}에 있어요. 그 맵까지 가는 길은 클래식 지도 자료에 없어요.` : '클래식 지도에 없는 맵이라 길 자료가 없어요. 리파인에서 새로 생긴 곳일 수 있어요.';
    return `${tg.label}: ${why}`;
  }
  if (!R) {
    if (!NAV.full) return `${tg.label}까지 가는 길은 아직 자료를 모으는 중이에요. 다 모으면 알려 드릴 수 있어요.${npcSay}`;
    const blind = [...tg.ids].every(i => !NAV.maps[i].out) ? NAV_BLIND : '';      // 갈 곳 맵들에 문 자료가 하나도 없음 (가릉도 일대 같은 곳)
    const h = hint(r.tpHint);          // 걸어서 이어진 길이 없는 곳: 비서로 가는 길
    if (r.origin) return `${r.origin.name}에서는 ${tg.label}까지 이어진 길을 찾지 못했어요.${h}${blind}${npcSay}`;
    if (blind) return `${tg.label} 근처는 지도 자료에 문이 없어서 길을 찾지 못했어요.${h}${blind}${npcSay}`;
    return `${tg.label}까지 이어진 길을 자료에서 찾지 못했어요.${h || ' 배나 NPC가 옮겨 주는 곳일 수 있어요.'}${npcSay}`;
  }
  const S = R.steps, start = navSpoken(R.from);
  if (!S.length) return `${josa(start, '은/는')} 출발하는 마을이에요. 어디서 가는지 같이 말해 주면 그 길을 찾아 드려요.${npcSay}`;
  const lead = r.here != null ? `지금 있는 ${start}에서` : r.origin ? `${start}에서` : `${start}에서 출발해`;
  if (R.tp) {        // 걸어서 못 감: 비서로 먼저
    const tp = R.tp, rest = S.slice(1), how = rest.length <= 3 ? chain(rest) : gist(rest);
    let t = `${r.here != null ? `지금 있는 ${start}에서는` : `${start}에서는`} 걸어서 ${tg.label}까지 이어진 길이 없어요.`;
    const ob = navOuterOf(R.from);          // 건물·굴 안: 비영사천문으로 나가는 바깥 맵도 따져 봤음
    if (ob >= 0) t += ` 비영사천문으로 ${navSpoken(ob)}에 나가도 거기서 이어진 길이 자료에 없어요.`;
    const go = rest.length ? `${tp.home ? `${tp.town}에` : roOf(tp.town)} 가서${rest.length <= 3 ? ',' : ''} ${how}.` : `바로 ${roOf(tp.town)} 가요.`;
    t += tp.home ? ` ${tp.say}로 ${go}` : ` ${josa(tp.say, '이/가')} 있으면 ${go}`;
    t += shipSay(rest, rest.length <= 3);
    if (tp.alt) t += ` 없으면 ${tp.alt.say}로 ${tp.alt.town}에 가서 ${gist(tp.alt.steps, ['국내성', '부여성'])}.${rest.some(s => s[4] === 7) ? '' : shipSay(tp.alt.steps, false)}`;
    return t + ' 도착하면 거기서부터 화살표로 안내할게요.' + flags(R) + npcSay;
  }
  let s;
  if (S.length <= 5) s = `${lead} ${[...S.slice(0, -1).map(part), end(S[S.length - 1])].join(', ')}.`;
  else s = `${lead} 맵을 ${S.length}번 옮겨요. 처음엔 ${part(S[0])}, 끝에는 ${part(S[S.length - 2])}, ${end(S[S.length - 1])}. 전체 길은 화면에 있어요.`;
  s += shipSay(S, S.length <= 5 || [S[0], S[S.length - 2], S[S.length - 1]].some(st => st && st[4] === 7));          // 배: 승선권 사는 곳
  if (R.odd) s += ' 리파인에서 모양이 바뀐 맵을 지나서 좌표가 조금 다를 수 있어요.';
  if (R.learned) s += ' 걸어 다니며 배운 문이 들어 있어서 좌표가 몇 칸 다를 수 있어요.';
  if (R.statue) s += ' 지도 자료에 문이 없어서 입구를 지키는 수호상 자리로 안내해요. 입구는 수호상 한두 칸 옆이에요.';
  if (R.sea) s += ' 리파인에서 확인되지 않은 클래식 바닷길(용궁·상해)이 들어 있어요.';
  if (R.guess) s += ` 지도 자료에 없어서 공략과 짐작으로 넣은 문(${guessOf(R)})이 들어 있어 자리가 다를 수 있어요.`;
  s += hint(r.tpHint, ' 그게 더 빨라요.');          // 비서가 훨씬 빠름
  return s + npcSay;
}

/* ---------- 말 풀이 ---------- */
const WAKE = /(자비스|쟈비스|자비쓰|자비수|재비스|저비스|jarvis|javis)(야|아)?/gi;
J.hasWake = t => { WAKE.lastIndex = 0; return WAKE.test(String(t)); };
J.unwake = t => String(t || '').replace(WAKE, ' ').replace(/\s+/g, ' ').trim();          // 부르는 말(자비스)을 뗀 말 (ui.js 의 내 승급 물음 가리기)
const SLANG = [
  // "내비·네비·내비게이션"은 길찾기를 부르는 말. 낱말 그대로 두면 이름 속("국내비밀세작의집")이나 소리가 비슷한 이름("네고개")에 걸림
  //   (2026-12-15 "내비기능 명령어뭐야? 안되는데": "내비 켜줘"가 국내비밀세작의집 길로 갔음)
  [/(^|\s)(내비|네비)(게이션|게)?(?=$|\s|[?.,!]|로|를|을|좀|켜|해|시작|모드|기능|명령|써|쓰|는|도|만|요)/g, '$1길찾기 '],
  // "왕퀘"를 "왕쾌해"로 들은 것 (2026-12-15 일레븐랩스 녹음 시험: Whisper 가 목소리 다섯에서 똑같이)
  [/왕\s?(쾌|괘|궤|퀘)해?(?=$|\s|[?.,!])/g, '왕퀘'],
  // "몇 렙"을 "멸렙·멸랩·멸렛·연렙·연랩·연렉"으로, "몇 렙부터"를 "멸레프터·연례포터"로 들은 것
  //   (2026-12-15 새 녹음 시험: Whisper 가 여덟 목소리 모두 "일본 몇 렙부터 가?"를 이렇게 들음). 게이머 말 "열렙"은 그대로 둠
  [/(^|\s)(멸|연|면|몃)\s?(레|례)(프|퍼|포)터/g, '$1몇 렙부터'],
  [/(^|\s)(멸|연|면|몃)\s?(렙|랩|렛|렉)(?=부터|부턴|에|이야|이면|이|짜리|까지|정도|쯤|은|는|돼|되|대|$|\s|\?)/g, '$1몇 렙'],
  // 크롬(구글 서버)은 "몇 렙부터"를 "열렙부터"로 들음 (같은 시험). "열렙 중이야·열렙하자"는 그대로: '부터'가 붙을 때만
  [/(^|\s)열\s?(렙|랩)(?=부터|부턴)/g, '$1몇 렙'],
  [/(^|\s)(멸|면|몃)\s?(레벨|레베|레델|레밸)/g, '$1몇 레벨'],
  [/퀘(?!스트)/g, ' 퀘스트 '], [/([가-힣])(퀘스트|몬스터|이벤트)/g, '$1 $2'], [/(드랍|드롭|보스)템/g, '$1 아이템 '], [/(^|\s)템(?=$|\s|[은는이가을를도])/g, '$1아이템'],
  [/몹/g, ' 몬스터 '], [/렙/g, '레벨'], [/어케|어캐|우케|어떠케|어떡케/g, '어떻게'], [/스텟/g, '스탯'],
  // 받아쓰기가 "레벨·렙"을 잘못 들은 것: "몇 랩에", "몇 벨", "네벨부터" (숫자나 '몇' 뒤에서만)
  [/(몇|\d)\s*(랩|벨|네벨)(?=$|\s|\?|에|부터|이|은|짜리|인데|까지|대|정도|쯤)/g, '$1 레벨'], [/네벨/g, '레벨'],
  // "63레델", "귀환 열레베 베워" (레벨), "흉과 몇 레벨부터야" (흉가) — 2026-12-15 시험에서 여러 목소리가 똑같이 틀림
  [/(몇|\d|열|멸)\s*레(델|베|밸)(?=$|\s|\?|에|의|부터|이|은|짜리|인데|까지|대|정도|쯤)/g, '$1 레벨'],
  [/흉과(?=$|\s|\?|에|는|은|가|도|몇)/g, '흉가'],
  // "귀환 몇 레벨에 배워"를 "열렙의 배와"·"레베 베어"로 들은 것: "배와"가 NPC "배"로 가지 않게 배워로
  [/레벨(에|의)?\s*(데|대|세|베|빼|패|배)(워|와|어)(?=$|\s|\?|[.,!]|요)/g, '레벨에 배워'],
];
const IR = {
  quest: /퀘스트|임무|의뢰/,
  how: /어떻게|어떡|방법|하는\s*법|깨는|깨지|깨야|깨려|공략|순서|진행/,
  where: /어디|어딨|어딧|위치|장소|어느\s*맵|어느\s*사냥터/,
  drop: /드랍|드롭|떨구|떨궈|떨어뜨|떨어트|떨어져|뭐\s*나와|뭐\s*나오|뭘\s*줘|뭐\s*줘|뭐\s*주|(뭐|뭘|머|모|몰)\S{0,2}\s*떨|못\s*떨(궈|고|구|거)/,      // 끝 둘은 "뭐 떨고?"·"못떨거"(뭐 떨궈를 잘못 들음)
  get: /얻|구해|구하|구할|구함|파는|팔아|팔지|파냐|파나|판매|사야|사지|사는\s*곳|살\s*수|획득|입수|먹어|먹지|먹을|먹는|나와|나오|나옴|누가\s*(줘|주|드랍|드롭|떨|팔)|누구한테/,
  recipe: /조합|재료|만들|만드|제작|제조/,
  stat: /옵션|능력치|스탯|효과|성능|정보|뭐야|뭐임|뭐지|뭔데|뭐냐|무슨|어때|설명|알려|가르쳐/,
  spell: /마법|스킬|기술|주문/,
  learn: /배우|배워|배움|습득|레벨(에|의)?\s*(데|대|세|베|빼|패|배)(워|와|어)/,      // 끝은 "몇 레벨에 데워"·"열렙의 배와"·"레벨 베어"(배워를 잘못 들음)
  mob: /몬스터|체력|피통|경험치|보스/,
  kill: /잡아|잡지|잡는|잡을|잡으|사냥/,
  npc: /엔피시|npc|상인|상점/,
  map: /사냥터|던전/,
  ach: /칭호|업적/,
  job: /승급|전직/,
  event: /이벤트|행사/,
  reward: /보상/,
  when: /언제|몇\s*시|기간|일정|요일/,
  item: /아이템|장비/,
  level: /레벨|착용/,
  sell: /팔아|팔지|파냐|파나|파는|판매/,
  ask: /\?|[가-힣](지|냐|니|까|나요|가요|어요|아요|해요|죠|줘|줘요|세요|는데)\s*$/,
};
const PARTICLE = /(에서는|에서도|에서|에게서|에게|한테서|한테|으로는|으로|이라는|라는|이랑|하고|까지|부터|처럼|보다|은요|는요|이요|은|는|이|가|을|를|의|에|도|만|로|랑|과|와|요|야)$/;
const PART_ONLY = /^(은|는|이|가|을|를|의|에|에서|에게|한테|도|만|로|으로|랑|이랑|하고|과|와|요|야|이야|은요|는요|이요|에는|에선|에도|이나|나|인데|인데요|이면|이고|이니까|이라서|이라면)$/;      // 인데·이면: "용궁인데 문어장군굴 가는 길"(지금 있는 곳)
const STOP = new RegExp('^(' + ('어떻게 어떡해 어디 어디서 어디야 어디지 어디임 어디냐 어딨어 어딨지 어딨냐 어딨음 뭐 뭘 뭔 뭐야 뭐지 뭐임 뭔데 뭐냐 뭐가 무슨 무엇 어느 어떤 몇 얼마 언제 누가 누구 왜 '
  + '하지 하냐 하나 하니 하는 하는거 하는거야 하는법 하는지 해 해요 해야 해야해 해야돼 해야하지 해야되지 해야하냐 할까 할수 하면 하면돼 하려면 되 돼 되지 되나 되냐 됨 '
  + '알려줘 알려 알려줄래 가르쳐줘 찾아줘 찾아 보여줘 보여 검색 검색해줘 말해줘 줘 주세요 좀 이거 그거 저거 이게 그게 요거 이 그 저 요 근데 혹시 아 음 어 자 야 아니 지금 요즘 다시 한번 제일 가장 많이 잘 빨리 '
  + '나와 나오지 나오냐 나와요 나오는 나옴 떨궈 떨구지 떨구냐 떨구는 드랍 드롭 드랍해 드랍하지 주지 주냐 줘요 주는 팔아 팔지 파냐 파는 파는곳 사 사지 사야 사는 사는곳 구해 구하지 구하냐 구하는 구하는법 구할 '
  + '얻어 얻지 얻냐 얻는 얻는법 가 가지 가야 가야해 가는 가는법 가는길 있어 있지 있냐 있나 있는 없어 없나 잡아 잡지 잡는 잡는법 잡으면 깨 깨지 깨는 깨는법 깨야 '
  + '퀘스트 임무 의뢰 몬스터 아이템 장비 마법 스킬 기술 주문 조합 재료 조합법 제작 만들어 만들지 만드는 만드는법 만들려면 옵션 능력치 스탯 효과 성능 정보 설명 위치 장소 보상 칭호 업적 승급 전직 이벤트 행사 일정 '
  + '레벨 체력 경험치 배워 배우지 배우는 배우냐 방법 공략 순서 진행 거 것 건 수 때 법 곳 데 애 걔 얘 내가 나 우리 너 니가 목록 종류 전부 전체 다 '
  + '진짜 완전 너무 그냥 이번 저번 오늘 이제 관련 관련된 대해 대해서 깨고 하고 싶은데 싶어 있는데 사냥터 던전 맵 지역 마을 필드 좋네 좋다 좋아 '
  + '그럼 그러면 그래서 그리고 그런데 그러니까 그것 이것 저것 그건 이건 그걸 이걸 그놈 그녀석 쟤 거기 여기 저기 그곳 이곳 거긴 거기서 여기서 방금 아까 주는 받는 해야하는 하려는').split(' ').join('|') + ')$');
const QWORD = /^(어디|어딨|어딧|어떻|어떡|뭐|뭘|뭔|무슨|무엇|몇|얼마|언제|누가|누구|알려|가르쳐|찾아|보여|검색|말해|궁금)/;   // 묻는 말·시키는 말은 이름이 아님
const isStop = k => STOP.test(k) || QWORD.test(k) || STOP.test(k.replace(PARTICLE, ''));
// "여우굴 어떻게 깨?" 처럼 이 말 바로 뒤의 짧은 흔한 말(깨)은 이름이 아니라 동사 ("자비스"라고 불러 물어도)
const VERB_ADV = /^(어떻게|어떡해|어찌|어떻게든|못|안|다|빨리|쉽게|혼자|같이|먼저|겨우|결국|드디어)$/;
// 이름 뒤에 붙어도 되는 말: 조사(PARTICLE, 두세 겹까지), 숫자("4층"), 그리고 아래 것
const TAIL_EXTRA = /^(엔|에선|에겐|이야|이나|나|쯤|정도|들|님)$/;
const tailOk = rest => {
  for (let r = rest, i = 0; i < 3; i++) {
    if (!r || /^\d/.test(r) || TAIL_EXTRA.test(r)) return true;
    const n = r.replace(PARTICLE, '');
    if (n === r) return false;
    r = n;
  }
  return false;
};
const MISHEARD = /([가-힣])(깨|께|케|쾌)(?=\s|$)/g;      // "왕퀘"를 "왕깨·왕께·왕케"로 받아쓴 경우
const NOT_QUE = /(함께|어깨|참깨|들깨|상쾌|유쾌|통쾌|어케|이케|어떠케)$/;

/* 두 글자열의 편집 거리 (max 를 넘으면 max+1) */
function editDist(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < low) low = cur[j];
    }
    if (low > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
/* 소리도 가깝고(편집 거리 maxS 이하) 글자(자모)도 너무 다르지 않은가 */
const soundsLike = (a, b, maxS) => editDist(sound(a), sound(b), maxS) <= maxS && editDist(jamo(a), jamo(b), Math.max(2, Math.floor(jamo(b).length * 0.34))) <= Math.max(2, Math.floor(jamo(b).length * 0.34));

/* 굴 이름 바로잡기: 받아쓰기가 굴 이름을 둘로 나누거나 '굴'을 다른 소리로 들은 것
     "자후 굴"→자호굴, "인어장군 돌"→인어장군굴, "해마장군 이군"→해마장군의굴, "자고 글을"→자호굴을, "해마 장군 얼굴"→해마장군의굴(크롬 기기 안 인식)
     "해파리장군불"·"장군 물"→장군굴, "문어장국물"→문어장군굴, "자혹을"·"문어장국을"→자호굴·문어장군굴 (2026-12-15 일레븐랩스 녹음 시험에서 세 인식기 모두)
   앞 낱말 + 굴 이 실제 굴 이름(의 끝부분: "고구려자호굴"의 "자호굴")과 소리가 가까울 때만 붙인다 */
const GUL_SYL = '(굴|골|콜|글|불|돌|군|꿀|굳|귤|쿨|물)';
const GUL_TAIL = new RegExp('^(의|이|에|위|얼|2|1)?' + GUL_SYL + '(을|를|이|가|은|는|에|에서|으로|로|도|의|에는|으로는)?(가는길|가는법|가는|가려면)?(\\?*)$');      // "해마장군 2골"(의굴), "골가는길"
const GUL_END = /^(.{2,}?)(굴|골|콜|글|불|물|볼)(을|를|이|가|은|는|에|에서|으로|로|도|의|에는|으로는)?(\?*)$/;
const GUL_KEUL = /^(.+?)([가-힣])을(\?*)$/;          // "자혹을": '굴'의 ㄱ이 앞 글자 받침으로 붙고 "울"이 "을"로 들림
let GULS = null;
function gulNames() {
  if (GULS) return GULS;
  const m = new Map();
  for (const e of E) if ((e.type === 'area' || e.type === 'map') && /굴$/.test(e.name)) {
    const k = nk(e.name);
    for (let i = 0; i + 3 <= k.length; i++) { const sfx = k.slice(i); if (!m.has(sfx)) m.set(sfx, sfx); }
  }
  return GULS = [...m.keys()];
}
function gulNear(c) {
  let best = null, bd = 9;
  for (const g of gulNames()) {
    const max = g.length >= 4 && sound(g).length >= 9 ? 2 : 1;      // 세 글자 이름은 한 소리만 ("자국 콜"이 '장군굴'로 붙지 않게)
    if (Math.abs(g.length - c.length) > 1) continue;
    const d = editDist(sound(c), sound(g), max);
    if (d <= max && d < bd && soundsLike(c, g, max)) { best = g; bd = d; if (!d) break; }
  }
  return best;
}
/* 도성 이름 바로잡기: "평양선·평양송 가는 길" → "평양성 가는 길"
   (2026-12-15 새 녹음 시험: Whisper 가 "평양성"을 "평양선·평양송"으로 들음)
   앞 글자 + 성 이 맵·지역 이름이고, 들은 말 자체는 이름이 아니며, 곳·사냥터를 묻는 말일 때만 바꾼다 ("국내선 타고 제주도 가" 같은 평소 말은 그대로) */
const TOWN_END = /^(.{1,5}?)(선|송|썽|셩)(에서부터|에서|부터|으로|로|에|은|는|이|가|을|를|도|의)?(\?*)$/;
let TOWNS = null;
function townFix(t) {
  if (!(NAV_CUE.test(t) || NAV_CUE2.test(t) || IR.where.test(t) || IR.map.test(t) || /사냥|추천|레벨/.test(t))) return t;
  if (!TOWNS) { TOWNS = new Set(); for (const e of E) if (e.type === 'map' || e.type === 'area') for (const key of e.keys) if (/성$/.test(key.k)) TOWNS.add(key.k); }
  const all = allKeys();
  return t.split(' ').map(w => {
    const m = TOWN_END.exec(w);
    if (!m || isStop(w)) return w;
    const base = nk(m[1]);
    if (!base || !TOWNS.has(base + '성') || all.includes('\n' + base + nk(m[2]) + '\n')) return w;
    return m[1] + '성' + (m[3] || '') + (m[4] || '');
  }).join(' ');
}
/* 띄어 들은 이름 붙이기: "비밀 세작의 집 가는 법" → "비밀세작의집 가는 법"
   (2026-12-15 시험: 맞게 들었는데도 띄어 쓴 탓에 앞 낱말 "비밀"이 NPC 이름으로 잡혀 엉뚱한 답을 했음)
   붙인 말(다섯 글자 이상, 낱말 둘~넷, 끝 낱말의 조사는 떼고 견줌)이 어떤 이름 속에 그대로 있을 때만 붙인다 */
let ALLK = null;
const allKeys = () => ALLK || (ALLK = '\n' + E.map(e => e.keys.map(k => k.k).join('\n')).join('\n') + '\n');
function joinFix(t) {
  allKeys();
  const w = t.split(' '), out = [];
  for (let i = 0; i < w.length; i++) {
    let n = Math.min(4, w.length - i);
    for (; n >= 2; n--) {
      if (isStop(w[i]) || w.slice(i, i + n).some(x => Object.values(IR).some(re => re.test(x)))) { n = 1; break; }      // "초보 사냥터"처럼 묻는 말(사냥터)이 낀 것은 붙이지 않음
      const k = nk(w.slice(i, i + n - 1).join('') + w[i + n - 1].replace(PARTICLE, ''));
      if (k.length >= 5 && ALLK.includes(k)) break;
    }
    if (n >= 2) { out.push(w.slice(i, i + n).join('')); i += n - 1; } else out.push(w[i]);
  }
  return out.join(' ');
}
function gulFix(t) {
  const w = t.split(' ');
  const out = [];
  // 새로 넣은 "물·불"·"자혹을" 꼴은 곳을 묻는 말일 때만 ("문어 장국물 맛있다", "자혹을 견뎌" 같은 평소 말은 그대로)
  const placey = NAV_CUE.test(t) || NAV_CUE2.test(t) || IR.where.test(t) || IR.mob.test(t) || IR.map.test(t) || IR.kill.test(t) || IR.drop.test(t);
  for (let i = 0; i < w.length; i++) {
    const a = w[i];
    if (i + 1 < w.length && a.length >= 2 && !isStop(a)) {
      // "해마장군 이 굴" 처럼 '의'가 따로 떨어진 것까지
      let j = i + 1, mid = '';
      if (/^(의|이|에)$/.test(w[j]) && j + 1 < w.length && new RegExp('^' + GUL_SYL).test(w[j + 1])) { mid = '의'; j++; }
      const m = GUL_TAIL.exec(w[j]);
      if (m && (m[2] !== '물' || placey)) {
        const g = gulNear(a + (mid || (m[1] ? '의' : '')) + '굴') || ((mid || m[1]) ? gulNear(a + '굴') : null);
        if (g) { out.push(g + (m[3] || '') + (m[4] ? '' : m[5] || '')); if (m[4]) out.push(m[4] + (m[5] || '')); i = j; continue; }
      }
    }
    // 한 낱말 안에서 굴 이름이 틀린 것: "자후굴", "인어장군골"
    const m2 = GUL_END.exec(a);
    if (m2 && !isStop(a) && (!/^(불|물|볼)$/.test(m2[2]) || placey)) {          // "여우볼" → 여우굴
      const g = gulNear(nk(m2[1]) + '굴');          // nk: "4호굴" → 사호굴 (자호굴을 잘못 들음)
      if (g) { out.push(g + (m2[3] || '') + (m2[4] || '')); continue; }
    }
    // "자혹을"→자호굴, "문어장국을"→문어장군굴: 받침 ㄱ 을 떼고 '굴'을 붙여 봄 (세 글자 이상 굴 이름과 소리가 가까울 때만)
    const m3 = placey && GUL_KEUL.exec(a);
    if (m3 && !isStop(a)) {
      const c = m3[2].charCodeAt(0) - 0xAC00;
      if (c >= 0 && c < 11172 && c % 28 === 1) {
        const g = gulNear(m3[1] + String.fromCharCode(0xAC00 + c - 1) + '굴');
        if (g) { out.push(g + (m3[3] || '')); continue; }
      }
    }
    out.push(a);
  }
  return out.join(' ');
}
/* 몬스터 이름 → 그 이름의 굴 (인어장군 → 인어장군굴, 해마장군 → 해마장군의굴). 없으면 null */
const REF_LAIR = name => E.find(e => e.type === 'area' && (e.name === name + '굴' || e.name === name + '의굴')) || null;
/* 사냥 지역 이름을 조금 틀리게 들었을 때 ("용군" → 용궁) */
const HUNT_NEAR = [['용궁', '용궁'], ['일본', '일본'], ['중국', '중국'], ['도삭산', '도삭산'], ['환상의섬', '환상의섬'], ['국내성', '국내성·부여성'], ['부여성', '국내성·부여성']];
function huntRegionNear(toks) {
  for (const x of toks) {
    const k = x.k.replace(PARTICLE, '');
    if (k.length < 2 || isStop(k) || /\d/.test(k)) continue;
    for (const [name, b] of HUNT_NEAR) if (Math.abs(k.length - name.length) <= 1 && soundsLike(k, name, 1)) return b;
  }
  return '';
}

const COMMANDS = [
  ['close', /^(닫아|닫아줘|닫어|접어|접어줘|됐어|됐다|그만|들어가|치워|치워줘|닫기)$/],
  ['next', /^(다음|다음거|다음꺼|다른거|다른거보여줘|다음결과)$/],
  ['back', /^(뒤로|뒤로가|뒤로가기|이전|이전으로)$/],
  ['mute', /^(조용히|조용히해|음소거|말하지마)$/],
  ['repeat', /^(다시말해|다시말해줘|다시읽어줘|읽어줘|다시)$/],
  ['open', /^(펼쳐|펼쳐줘|열어|열어줘|크게)$/],
  ['web', /^(검색해|검색해줘|검색해봐|인터넷검색|인터넷검색해줘|인터넷에서찾아줘|인터넷에서찾아봐|찾아봐|네이버검색|네이버에서찾아줘)$/],
  // 길 따라가기 끄기: "내비 꺼", "길 안내 그만" (내비는 SLANG 에서 길찾기로 바뀜)
  ['navstop', /^(길찾기|길안내|안내|따라가기)(좀)?(꺼|꺼줘|꺼요|꺼봐|끄기|끄자|끌래|그만|그만해|그만해줘|그만하자|멈춰|멈춰줘|중지|중지해|종료|종료해|끝|끝내|끝내줘|취소|해제)$/],
];
// 길을 따라가는 중에만: "다음은?", "어디로 가?", "몇 칸 남았어?" → 지금 안내를 다시 말함
const NAV_NOW = /^(다음은|다음엔|다음에는|그다음|그다음은|이제어디|이제어디로|어디로|어디로가|어디로가야|어디로가야돼|어디로가야해|어느쪽|어느쪽으로|몇칸|몇칸남았|몇칸남았어|몇칸남았지|몇칸가|얼마나남았|얼마나남았어|얼마나더|얼마나더가|지금어디|지금어디야|여기어디|여기어디야|어떻게가|어떻게가야돼|어떻게가야해|길알려줘|길안내|안내해줘)$/;

function typeBonus(type, I) {
  let b = ({ quest: 5, item: 4, mob: 4, spell: 4, area: 3, npc: 2, event: 2, job: 2, ach: 1, map: 0 })[type] || 0;
  if (I.quest) b += type === 'quest' ? 40 : -10;
  if (I.spell || I.learn) b += type === 'spell' ? 30 : 0;
  if (I.recipe) b += type === 'item' ? 12 : 0;
  if (I.mob || I.kill) b += type === 'mob' ? 20 : type === 'area' ? 8 : 0;
  if (I.npc) b += type === 'npc' ? 30 : 0;
  if (I.map) b += type === 'area' || type === 'map' ? 25 : 0;
  if (I.ach) b += type === 'ach' ? 35 : 0;
  if (I.event) b += type === 'event' ? 35 : 0;
  if (I.when) b += type === 'event' ? 20 : 0;
  if (I.job) b += type === 'job' ? 35 : 0;
  if (I.item || I.level) b += type === 'item' ? 15 : 0;
  if (I.get || I.drop) b += type === 'item' ? 10 : type === 'mob' ? 6 : 0;
  if (I.where) b += type === 'npc' ? 12 : type === 'mob' || type === 'area' || type === 'map' ? 10 : type === 'item' ? 6 : 0;
  if (I.how && !I.quest) b += type === 'quest' ? 8 : 0;
  return b;
}
function focusOf(type, I) {
  if (type === 'item') return I.recipe ? 'recipe' : (I.get || I.where || I.drop || I.how) ? 'get' : (I.level || I.stat) ? 'stat' : 'all';
  if (type === 'mob') return (I.drop || I.reward) ? 'drop' : (I.where || I.kill) ? 'where' : 'all';
  if (type === 'quest') return I.reward ? 'reward' : 'how';
  if (type === 'spell') return (I.learn || I.level || I.where || I.get) ? 'learn' : 'all';
  if (type === 'npc') return I.sell ? 'sell' : I.where ? 'where' : 'all';
  return 'all';
}

/* 어떤 대상(지역·맵·NPC·몬스터·아이템)이나 낱말과 얽힌 퀘스트. 가까운 것부터 */
function questsAbout(e, words) {
  const out = [];
  for (const qe of E) {
    if (qe.type !== 'quest') continue;
    const r = qe.ref.rel; let s = 0;
    if (e) {
      const k = e.keys[0].k;
      if (qe.keys.some(x => x.k.includes(k))) s += 4;
      else if (k.length >= 2 && r.txt.includes(k)) s += 2;
      if (e.type === 'area') { if (r.regions.has(e.name) || [...r.maps].some(m => baseOf(m) === e.name || e.ref.names.includes(m))) s += 2; }
      else if (e.type === 'map') { if (r.maps.has(e.name)) s += 3; }
      else if (e.type === 'npc') { if (r.npcs.has(e.id)) s += 3; }
      else if (e.type === 'mob') { if (r.mobs.has(e.id)) s += 3; }
      else if (e.type === 'item') { if (r.items.has(e.id)) s += 3; }
    }
    if (words && words.length && words.every(w => r.txt.includes(w))) s += 2;
    if (s) out.push([qe, s]);
  }
  return out.sort((a, b) => b[1] - a[1]).map(x => x[0]);
}

/* 어떤 것(e)과 이어진 다른 종류의 것들 — 이어 묻는 말("그 퀘스트", "그 몬스터")을 풀 때 씀 */
function related(e, type) {
  const x = e.ref, out = [];
  const add = (t, id) => { const r = REF.get(t + ':' + id); if (r && r !== e && !out.includes(r)) out.push(r); };
  const place = nm => { const b = baseOf(nm); if (REF.has('area:' + b)) add('area', b); else add('map', nm); };
  if (type === 'quest') {
    // 아이템 설명에 "퀘스트: 정령의 옷 보상" 처럼 이름이 적혀 있으면 그 퀘스트가 먼저
    if (e.type === 'item') for (const s of x.src || []) {
      const m = /퀘스트\s*[:：]\s*(.+?)\s*(보상|\(|$)/.exec(String(s));
      const k = m && nk(m[1]);
      const q = k && E.find(q => q.type === 'quest' && q.keys.some(y => y.k === k));
      if (q && !out.includes(q)) out.push(q);
    }
    for (const q of questsAbout(e)) if (q !== e && !out.includes(q)) out.push(q);
    return out;
  }
  if (e.type === 'quest') {
    const r = x.rel;
    if (type === 'item') {          // 보상으로 주는 것(퀘스트 자료에 적힌 것 + 아이템 설명에 이 퀘스트 보상이라고 적힌 것)이 먼저, 그다음 필요한 것
      for (const s of (x.d && x.d.steps) || []) ((s.reward && s.reward.items) || []).forEach(([i]) => add('item', i));
      const names = e.keys.map(y => y.k);
      for (const it of E) if (it.type === 'item') for (const s of it.ref.src || []) { const m = /퀘스트\s*[:：]\s*(.+?)\s*(보상|\(|$)/.exec(String(s)); if (m && names.includes(nk(m[1]))) add('item', it.id); }
      r.items.forEach(i => add('item', i));
    }
    else if (type === 'mob') r.mobs.forEach(i => add('mob', i));
    else if (type === 'npc') r.npcs.forEach(i => add('npc', i));
    else if (type === 'area') { r.regions.forEach(n => add('area', n)); if (!out.length) r.maps.forEach(place); }
  } else if (e.type === 'item') {
    if (type === 'mob') (x.dr || []).forEach(i => add('mob', i));
    else if (type === 'npc') (x.sh || []).forEach(s => add('npc', s[0]));
  } else if (e.type === 'mob') {
    if (type === 'item') (x.dr || []).forEach(i => add('item', i));
    else if (type === 'area') (x.maps || []).forEach(place);
  } else if (e.type === 'npc') {
    if (type === 'item') (x.sell || []).forEach(s => add('item', s[0]));
    else if (type === 'area') (x.loc || []).forEach(l => place(l[0]));
  } else if (e.type === 'spell') {
    if (type === 'npc') (x.how || []).forEach(h => { if (h.npc) add('npc', h.npc); });
  }
  return out;
}
J.related = related;

/* ---------- 이어 묻는 말 ----------
   이름 없이 가리키기만 한 말("그 퀘스트 어떻게 해", "그거 어디서 구해", "보상 뭐야")은 방금 본 것(ctx)에서 찾는다.
   ctx: { e: 보고 있는 카드의 대상, items: 보고 있는 목록, topic: 목록·AI 답의 제목, web: AI가 찾아 준 답을 보는 중, age: 그 카드를 띄운 뒤 지난 ms } */
const DEMO = /^(그|이|저|요|그거|이거|저거|요거|그것|이것|저것|그건|이건|그게|이게|그걸|이걸|그놈|그녀석|걔|얘|쟤|거기|여기|저기|그곳|이곳|거긴|거기서|여기서|방금|아까)$/;
const isDemo = k => DEMO.test(k) || DEMO.test(k.replace(PARTICLE, ''));
const ORDS = [[/첫\s*번째|첫째|맨\s*위|(^|\s)1\s*번/, 0], [/두\s*번째|둘째|(^|\s)2\s*번/, 1], [/세\s*번째|셋째|(^|\s)3\s*번/, 2], [/네\s*번째|넷째|(^|\s)4\s*번/, 3], [/다섯\s*번째|(^|\s)5\s*번/, 4], [/마지막|맨\s*(아래|밑|끝)/, -1]];
const ORD_WORD = /^(첫|첫번째|첫째|두|두번째|둘째|세|세번째|셋째|네|네번째|넷째|다섯|다섯번째|번째|번|마지막|맨|위|아래|밑|끝|[일이삼사오]|[일이삼사오]번|[일이삼사오]번째|걸|걸로|거로|꺼|로|으로)$/;      // 숫자는 nk 가 한자말로 바꿔 둠 ("2번" → "이번")
const STRONG = ['quest', 'how', 'drop', 'get', 'recipe', 'reward', 'learn', 'sell', 'level', 'kill', 'spell', 'item', 'npc', 'map'];      // 평소 대화에 잘 섞이지 않는, 게임 질문다운 말
const ASKING = ['how', 'where', 'reward', 'drop', 'get', 'recipe', 'sell', 'learn', 'level', 'kill'];
const LISTQ = /뭐\s*있|뭐가\s*있|목록|종류|전부|리스트|다\s*알려|다\s*보여/;
const TYPE_KO = { quest: '퀘스트', item: '아이템', mob: '몬스터', npc: 'NPC', area: '지역' };
const wantType = (I, t) => I.quest ? 'quest' : /몬스터/.test(t) ? 'mob' : I.npc ? 'npc' : I.item ? 'item' : I.map ? 'area' : null;
function followUp(cx, c, out) {
  const { t, toks, I, domain, direct, cands, tokenAt } = c;
  const age = cx.age || 0;
  const one = (e, alts) => { out.kind = 'entity'; out.e = e; out.focus = focusOf(e.type, I); out.alts = alts || []; out.how = 'follow'; out.score = 100; };
  // 목록을 보는 중: "두 번째 거", "2번 보여줘"
  if (cx.items && cx.items.length) {
    const o = ORDS.find(x => x[0].test(t));
    if (o && toks.every(x => ORD_WORD.test(x.k) || isStop(x.k) || isDemo(x.k))) {
      const e = cx.items[o[1] < 0 ? cx.items.length - 1 : o[1]];
      if (!e) return false;
      one(e); out.accept = direct || age <= 180000;
      return true;
    }
  }
  if (!toks.every(x => isStop(x.k) || isDemo(x.k))) return false;            // 다른 이름이 들어 있으면 새 질문
  const demo = toks.some(x => isDemo(x.k));
  const last = toks[toks.length - 1];
  if (cands.length && !demo && !(toks.length > 1 && cands.every(k => tokenAt(k.pos) === last))) return false;      // "깨 어디서 구해"(이름)는 새 질문, "어떻게 깨"(풀이말)는 이어 묻는 말
  if (!demo && (!domain || LISTQ.test(t) || I.event || I.job || I.ach)) return false;      // "퀘스트 목록", "이벤트 언제야" 는 새 질문
  // 부르지 않고 한 말은 까다롭게: 게임 질문다운 말이고, 카드를 본 지 얼마 안 됐을 때만 ("그게 뭐야", "너 어디야" 같은 대화에 반응하지 않게)
  const person = toks.some(x => /^(나|나는|난|내가|너|너는|넌|니가|네가|우리|우리는|누가|누구)$/.test(x.k));
  const ok = direct || (STRONG.some(k => I[k]) && !person && age <= (demo ? 180000 : 60000));
  const rest = t.replace(/\?/g, ' ').split(' ').filter(w => w && !isDemo(nk(w))).join(' ');
  const want = wantType(I, t), e = cx.e;
  if (!e) {
    if (cx.items && cx.items.length) {           // 목록을 보는 중인데 어느 것인지 말하지 않음: 하나뿐이면 그것, 아니면 같은 목록을 다시 보여 주고 고르게 함
      const pool = want ? cx.items.filter(x => x.type === want) : cx.items;
      if (pool.length === 1) one(pool[0]);
      else { out.kind = 'list'; out.title = cx.topic || ''; out.items = cx.items; out.count = cx.items.length; out.names = true; }
      out.accept = ok;
      return true;
    }
    // AI가 찾아 준 답이나 못 찾은 것에 이어 묻는 말: 도감으로는 풀 수 없으니, 앞선 대화와 함께 AI에게 넘김
    if (!cx.topic || !(demo || ASKING.some(k => I[k]))) return false;
    out.kind = 'none'; out.follow = cx.topic; out.viaWeb = !!cx.web; out.webq = (cx.topic + ' ' + rest).trim(); out.accept = direct;
    return true;
  }
  let tgt = e;
  if (want && want !== e.type && !((e.type === 'area' || e.type === 'map') && want !== 'quest')) {      // 지역 카드에는 몬스터·NPC가 이미 다 나옴
    const rel = related(e, want);
    if (rel.length === 1) tgt = rel[0];
    else if (rel.length > 1) {
      out.kind = 'list'; out.title = e.name + ' 관련 ' + TYPE_KO[want]; out.items = rel.slice(0, 60); out.count = rel.length; out.names = true;
      out.follow = e.name; out.text = (e.name + ' ' + rest).trim(); out.accept = ok;
      return true;
    } else if (want === 'quest') {
      if (!demo) return false;                   // "퀘스트 알려줘": 얽힌 퀘스트가 없으면 새 질문으로 봄
      out.kind = 'none'; out.follow = e.name; out.text = (e.name + ' ' + rest).trim(); out.webq = e.name + ' 퀘스트'; out.accept = ok;
      return true;
    }
  }
  one(tgt, tgt === e ? [] : [e]);
  out.follow = e.name; out.text = (tgt.name + ' ' + rest).trim(); out.accept = ok;
  return true;
}

/* opt: { direct: 직접 입력·호출어 뒤(무조건 답함), nation: '고구려'|'부여'|'', ctx: 방금 본 것(이어 묻는 말 풀이용) } */
J.understand = (raw, opt = {}) => {
  const r = navLate(understandQ(raw, opt), opt);
  return newsOf(r, opt) || r;          // "패치·업데이트·공지"를 물었으면 공식 디스코드 글에서 답함
};
// 이름을 조금 틀리게 말했거나 일부만 말해서 나중 단계에서 찾은 곳도 "가는 길"을 물었으면 길찾기로 ("자오굴 어떻게 가" → 자호굴)
// "가는 길·가는 법"을 "하는 길·타는 법"으로 잘못 들은 것: 굴·맵 이름 뒤에 그 말만 있을 때 ("비밀세작의집 하는 법")
const NAV_CUE2 = /(하는|타는|파는|가능)\s*(길|법|방법)\s*\??$/;
const navCue2 = r => r.kind === 'entity' && r.e && (r.e.type === 'area' || r.e.type === 'map') && NAV_CUE2.test(r.text) && !Object.keys(r.I || {}).some(k => k !== 'how' && k !== 'ask');
// 장소(지역·맵)는 만드는 물건이 아니므로 장소가 잡히고 "가는 법·길"까지 말했으면 "제작·만들"은 잘못 들은 말로 본다
//   ("비밀 세작의 집 가는 법"을 "비밀 제작의 집 가는 법"으로 들음, 2026-12-15 일레븐랩스 녹음 시험)
const navMadeNot = r => r.kind === 'entity' && navPlace(r.e) && NAV_CUE.test(r.text);
function navLate(r, opt) {
  if (!NAV.ok || !r.text || r.kind === 'nav' || r.kind === 'navhelp' || r.kind === 'hunt' || r.kind === 'command' || !(NAV_CUE.test(r.text) || navCue2(r)) || (NAV_NOT.test(r.text) && !opt.direct) || (r.I && (r.I.quest || (r.I.recipe && !navMadeNot(r)) || r.I.drop || r.I.sell || r.I.learn))) return r;
  // "군내성에서 자호굴 가는 길"·"구여성에서 여우굴 가는 길": 출발지를 조금 틀리게 들어 나중 단계에서 찾았으면 그곳은 출발지, 나머지가 갈 곳
  //   (2026-12-15 시험: 출발지가 갈 곳으로 잡혀 "국내성 가는 길"로 답했음)
  const om = NAV_OM.exec(r.text);
  if (om) {
    const o = navResolve(om[1], opt), g = o && navResolve(navRest(om[5]), opt);
    if (o && g && g.e !== o.e && [g.e, ...g.more].some(x => navTarget(x, 0).ids.size)) {
      const out = { raw: r.raw, text: r.text, woke: r.woke, I: r.I, domain: r.domain };
      navOut(out, g.e, navFloorIn(om[5]), o.e, opt, !!opt.direct || !!r.woke || NAV_ASK.test(r.text) || navBareAsk(r.text), g.more, null, +om[2] || 0);          // 층은 출발지 뒤에서만
      return out;
    }
  }
  let e = null, more = [];
  if (r.kind === 'entity' && navPlace(r.e)) { e = r.e; if (r.how === 'family') more = (r.fam || r.alts || []).filter(navPlace); }
  else if (r.kind === 'list' && r.items && r.items.length && r.items.every(navPlace)) { e = r.items[0]; more = r.items.slice(1, 60); }
  else if (r.kind === 'none') { const got = navResolve(navStrip(r.text), opt); if (got) { e = got.e; more = got.more; } }      // "사슴굴 가는 길": "길"까지 이름으로 찾다 못 찾음
  if (!e) return r;
  if (![e, ...more].some(x => navTarget(x, 0).ids.size)) {      // 클래식 지도에 없는 곳 (리파인에서 새로 생긴 맵 등)
    r.navNote = '가는 길은 클래식 지도 자료에 없는 맵이라 알려 드릴 수 없어요.';
    return r;
  }
  const out = { raw: r.raw, text: r.text, woke: r.woke, I: r.I, domain: r.domain };
  navOut(out, e, navFloorIn(r.text), null, opt, !!opt.direct || !!r.woke || NAV_ASK.test(r.text) || navBareAsk(r.text), more);
  return out;
}
function understandQ(raw, opt) {
  const r = understand(raw, opt);
  if (r.kind === 'entity' || r.kind === 'command' || r.kind === 'hunt' || r.kind === 'nav' || !r.text) return r;
  // 못 찾았으면 "퀘"를 잘못 받아쓴 말일 수 있음: "왕깨 어떻게 하지" → "왕 퀘스트 어떻게 하지"
  const fixed = r.text.replace(MISHEARD, (m, a, b, i, s) => NOT_QUE.test(s.slice(0, i + m.length)) ? m : a + ' 퀘스트');
  if (fixed === r.text) return r;
  const r2 = understand(fixed, Object.assign({}, opt, { direct: opt.direct || r.woke }));
  if (r2.kind !== 'entity' || r2.e.type !== 'quest') return r;
  r2.raw = r.raw; r2.woke = r.woke;
  return r2;
}
function understand(raw, opt) {
  let t = String(raw || '').toLowerCase().trim();
  const woke = J.hasWake(t);
  t = t.replace(WAKE, ' ');
  for (const [re, to] of SLANG) t = t.replace(re, to);
  t = t.replace(/[^a-z0-9가-힣\s?]/g, ' ').replace(/\s+/g, ' ').trim();
  t = joinFix(townFix(gulFix(t)));
  const direct = !!opt.direct || woke;
  const out = { raw: String(raw || ''), text: t, woke, kind: 'none', accept: false, I: {} };
  if (!t) return out;
  const whole = nk(t);
  for (const [cmd, re] of COMMANDS) if (re.test(whole)) { out.kind = 'command'; out.cmd = cmd; out.accept = true; return out; }
  if (opt.guide && NAV_NOW.test(whole)) { out.kind = 'command'; out.cmd = 'navnow'; out.accept = direct || whole.length <= 7; return out; }

  const I = out.I; let domain = 0;
  for (const k in IR) if (IR[k].test(t)) { I[k] = true; if (k !== 'ask') domain++; }
  const toks = t.replace(/\?/g, ' ').split(' ').map(w => ({ k: nk(w) })).filter(x => x.k);
  let f = ''; const starts = new Set(), ends = new Set();
  for (const x of toks) { x.s = f.length; starts.add(f.length); f += x.k; x.e = f.length; ends.add(f.length); }
  if (!f) return out;
  const tokenAt = p => toks.find(x => p >= x.s && p < x.e);
  const afterVerbAdv = tk => { const i = toks.indexOf(tk); return i > 0 && VERB_ADV.test(toks[i - 1].k); };
  const pref = e => opt.nation ? (e.name.includes(opt.nation) ? 1.5 : /고구려|부여/.test(e.name) ? -1.5 : 0) : 0;
  const adj = e => typeBonus(e.type, I) - (e.off ? 15 : 0) + pref(e);

  // 1) 이름이 말 속에 그대로 들어 있는가 (짧은 이름은 낱말 경계를 따짐: "이거 미친" 속의 "거미" 같은 우연을 막음)
  let cands = [];
  for (const e of E) for (const key of e.keys) {
    if (key.L > f.length) continue;
    let p = f.indexOf(key.k), hit = -1;
    while (p >= 0) {
      const end = p + key.L;
      let ok;
      if (key.L >= 4) ok = !key.alias || starts.has(p);      // 줄임말 열쇠는 낱말 첫머리에서만 ("용왕 퀘스트" 속의 "왕 퀘스트" 를 막음)
      else if (key.L === 3) ok = starts.has(p);
      else {
        const tk = tokenAt(p);
        ok = starts.has(p) && (ends.has(end) || PART_ONLY.test(f.slice(end, tk ? tk.e : end))) && (key.L === 2 || domain > 0 || direct)
          && (direct || toks.length === 1 || !(tk && STOP.test(tk.k)))       // "어떻게 깨" 의 "깨" 처럼 흔한 말과 같은 짧은 이름은 건너뜀
          && !(tk && STOP.test(key.k) && afterVerbAdv(tk));                   // 불러서 물어도 "어떻게·못·안 깨" 의 깨는 동사 (2026-12-15: "여우굴 어떻게 깨?"가 아이템 깨로 감)
      }
      if (ok) hit = p;                       // 뒤쪽 것이 남는다 (우리말은 뒤에 오는 말이 중심)
      p = f.indexOf(key.k, p + 1);
    }
    if (hit < 0) continue;
    // 이름이 낱말 앞부분에만 맞고 뒤에 조사·숫자가 아닌 소리가 붙었으면("사마귀고랭"·"사마귀불한" 속의 사마귀) 소리 하나 틀린 만큼 덜 믿는다.
    //   여러 후보 문장 가운데 또렷이 맞는 이름("사마귀 굴엔" → 사마귀굴)이 이기게 (2026-12-15 새 녹음 시험)
    const tkE = key.L >= 3 && !ends.has(hit + key.L) ? tokenAt(hit + key.L - 1) : null;
    const junk = tkE && !tailOk(f.slice(hit + key.L, tkE.e)) ? 7 : 0;
    cands.push({ e, key, pos: hit, end: hit + key.L, exact: true, score: 100 + Math.min(key.L, 10) * 3 - (key.alias ? 2 : 0) + hit / f.length * 2 + adj(e) - junk });
  }
  // 더 긴 이름에 덮인 짧은 이름은 버림
  cands = cands.filter(a => !cands.some(b => b.e !== a.e && (b.end - b.pos) > (a.end - a.pos) && b.pos <= a.pos && b.end >= a.end));

  // 0) 필요 경험치: "체력 100만 찍으려면 경험치 얼마나 들어", "힘 150에서 200까지 경험치", "지력 1당 경험치" (몬스터 힘의뱀·마려로 가지 않게 이름 찾기보다 먼저)
  if (myBaseQ({ t, toks, direct }, out) || xpCostQ({ t, toks, I, opt, direct }, out)) { out.domain = domain; return out; }
  // 1-0) 레벨에 맞는 사냥터: "63레벨 용궁 어디가 좋아?", "나 70렙인데 사냥 어디서 해"
  if (huntQ({ t, toks, I, cands, opt, direct }, out)) { out.domain = domain; return out; }
  // 1-0b) 길찾기: "문어장군굴 어떻게 가?", "국내성에서 용궁 가는 길", 이어서 "10층은?", 다른 카드를 보다가 "거기 어떻게 가?"
  if (navQ({ t, toks, I, cands, opt, direct, tokenAt }, out)) { out.domain = domain; return out; }
  // 갈 곳 없이 길만 물었고 방금 본 곳도 없으면 길찾기 쓰는 법 ("내비 켜줘", "길찾기", "어떻게 가?"). 부르지 않았으면 "길찾기·내비"라고 했을 때만
  if (NAV.ok && !opt.noNav && navHelpQ(t)) { out.kind = 'navhelp'; out.accept = direct || /길찾기/.test(t); out.domain = domain; return out; }

  // 1-1) 이어 묻는 말: 이름 없이 가리키기만 했으면 방금 본 것에서 찾음
  if (opt.ctx && followUp(opt.ctx, { t, toks, I, domain, direct, cands, tokenAt }, out)) { out.domain = domain; return out; }

  // 1-2) "적호 뭐 떨궈"를 "좋고 뭐 떨궈"·"초코 뭐 떨궈"로 들은 것 (2026-12-15 시험: 구글·기기 안 인식이 여러 목소리에서 똑같이)
  //   "<두 글자> 뭐 떨궈" 의 두 글자는 몬스터다. 소리가 한 곳까지만 다른 두 글자 몬스터가 하나뿐이면 그것으로 (흔한 말이어도, 글자가 달라도)
  if (I.drop && !cands.some(c => c.e.type === 'mob')) {
    const dm = /^([가-힣])\s?([가-힣])\s+(뭐|뭘|못|모|머)\s*떨(궈|구|고|거|어뜨|어트)/.exec(t);          // "저 코 뭐 떨궈" 처럼 한 글자씩 떨어져도
    if (dm) {
      const ds = sound(dm[1] + dm[2]); let best = [], bd = 2;
      for (const e of E) if (e.type === 'mob' && !e.off) for (const key of e.keys) if (key.L === 2) {
        const d = editDist(ds, key.s, 1);
        if (d < bd) { bd = d; best = [e]; } else if (d === bd && !best.includes(e)) best.push(e);
      }
      // 점수는 보통 소리 찾기(두 글자 이름)와 같게: 여러 후보 문장 가운데 하나를 고를 때 이 규칙이 다른 후보를 이기지 않도록
      //   (2026-12-15: 85점으로 두었더니 유나 목소리 "저코 뭐? 떨궈?"(적호)의 셋째 후보 "자후 뭐 떨고?"가 자호로 이겼음)
      if (best.length === 1) { const e = best[0]; cands = [{ e, key: e.keys.find(k => k.L === 2), fuzzy: bd, pos: 0, end: 2, score: 80 + 2 * 3 - bd * 7 + adj(e) }]; }
    }
  }

  // 2) 받아쓰기가 한두 글자 틀렸을 때: 자모 단위로 가장 가까운 이름
  const fj = jamo(f);
  // 짧은 이름(두 글자)만 그대로 들어 있으면 더 긴 이름을 조금 틀리게 들은 것일 수 있다: 긴 이름도 찾아봄
  //   "비밀세자 구직 하는 법" 속의 "비밀"(NPC) → 비밀세작의집
  const shortOnly = cands.length > 0 && cands.every(c => c.key.L <= 2);
  if ((!cands.length || shortOnly) && (direct || domain > 0 || I.ask || f.length <= 10)) {
    // 소리 열쇠로 견줌. 낱말 첫머리에서 시작하는 것만 본다 (말 한가운데의 우연한 닮음을 막음)
    //   소리가 닮았더라도 글자(자모)까지 너무 다르면 버린다: "진짜"가 "친자호"로 붙는 것을 막음
    //   known: 첫 낱말이 어떤 이름의 일부로 그대로 들어 있음 ("자호굴" → 고구려자호굴) → 한 소리 더 틀려도 받아 주는 것은 하지 않음 (자해골로 가지 않게)
    const knownWord = k => k.length >= 2 && E.some(e => e.keys.some(key => key.k.includes(k)));
    const wins = toks.map((x, i) => isStop(x.k) ? null : { p: x.s, known: knownWord(x.k.replace(PARTICLE, '').length >= 2 ? x.k.replace(PARTICLE, '') : x.k), s: sound(toks.slice(i, i + 4).map(y => y.k).join('')), j: jamo(toks.slice(i, i + 4).map(y => y.k).join('')) }).filter(Boolean);
    // 두 글자 이름("귀환"→"귀한")은 묻는 내용이 그 종류를 가리킬 때만, 낱말 하나와 통째로 견줌
    const two = toks.filter(x => !isStop(x.k)).map(x => x.k.replace(PARTICLE, '')).filter(k => k.length === 2).map(k => ({ s: sound(k), j: jamo(k) }));
    // 묻는 내용이 그 종류를 가리키는가: 두 글자 이름은 이때만 견주고, 긴 이름은 이때 한 소리 더 틀려도 받아 줌 ("현랑비 체력" → 현랑귀)
    const navCue = NAV_CUE.test(t), askLv = HUNT_ASKLV.test(t);
    const fits = e => (e.type === 'mob' && (I.mob || I.kill || I.drop || I.where)) || (e.type === 'spell' && (I.spell || I.learn || askLv)) || (e.type === 'quest' && I.quest)
      || (e.type === 'npc' && (I.npc || I.where || navCue)) || ((e.type === 'area' || e.type === 'map') && (I.map || I.where || I.quest || navCue))
      || (e.type === 'item' && (I.item || I.get || I.sell || I.recipe || /어디서\s*(사|팔|구)/.test(t)));
    const fz = [];
    for (const e of E) {
      if (e.type === 'map' && e.ref.area) continue;            // 번호 붙은 맵은 지역 카드가 대신함
      const fit = fits(e);
      for (const key of e.keys) {
        const lim = Math.max(2, Math.floor(key.j.length * 0.34));          // 자모로 이만큼까지만 달라도 됨
        if (key.L === 2 && !key.alias) {
          if (!shortOnly && fit && two.some(t => Math.abs(t.s.length - key.s.length) <= 1 && fuzzyIn(key.s, t.s, 1, true) <= 1 && fuzzyIn(t.s, key.s, 1, true) <= 1 && fuzzyIn(key.j, t.j, 2, true) <= 2)) fz.push({ e, key, fuzzy: 1, score: 79 + adj(e) });
          continue;
        }
        if (key.L < 3 || (key.alias && key.L < 4) || (shortOnly && key.L < 5)) continue;
        const n = key.s.length, base = n >= 14 ? 3 : n >= 9 ? 2 : 1, maxErr = base + (fit && !shortOnly && n >= 6 && base === 1 ? 1 : 0);      // 세 글자쯤 되는 이름만 (긴 이름은 이미 둘까지 받아 줌)
        let d = maxErr + 1, at = -1;
        for (const w of wins) {
          const me = w.known ? base : maxErr;
          if (n - me > w.s.length) continue;
          const x = fuzzyIn(key.s, w.s.length > n + me ? w.s.slice(0, n + me) : w.s, me, true);
          if (x <= me && x < d && fuzzyIn(key.j, w.j.slice(0, key.j.length + lim), lim, true) <= lim) { d = x; at = w.p; }
          if (!d) break;
        }
        if (d <= maxErr) fz.push({ e, key, fuzzy: d, pos: at, score: 80 + Math.min(key.L, 10) * 3 - d * 7 + adj(e) });
      }
    }
    if (!shortOnly) cands.push(...fz);
    else {          // 긴 이름이 짧은 이름과 같은 낱말에서 시작하면 긴 이름으로
      const long = fz.filter(b => cands.some(a => a.pos === b.pos));
      if (long.length) cands = cands.filter(a => !long.some(b => b.pos === a.pos)).concat(long);
    }
  }

  // 3) 이름의 일부만 말했을 때 ("자호굴", "반지"): 남은 낱말이 모두 들어 있는 이름
  let partialTotal = 0, unknown = 0, subj = [], said = [];
  if (!cands.length && (direct || domain > 0)) {
    subj = toks.filter(x => !isStop(x.k)).map(x => { const c = x.k.replace(PARTICLE, ''), cut = c.length >= 2 ? c : x.k; return { raw: x.k, cut, snd: sound(cut) }; });
    said = subj.map(s => s.cut);            // 이름일 법한 낱말 (도감에 없더라도): 인터넷 검색어로 씀
    // 글자가 들어 있거나, 소리가 같게 들어 있으면("자오굴" → 자호굴) 그 이름의 일부로 봄
    //   (소리로 견주는 건 글자로는 어디에도 없을 때만: "주막"이 "주마관"에 붙지 않게)
    for (const s of subj) s.txt = E.some(e => e.keys.some(key => key.k.includes(s.cut)));
    var hit = (key, s) => key.k.includes(s.raw) || key.k.includes(s.cut) || (!s.txt && s.snd.length >= 6 && key.s.includes(s.snd));      // 두 글자 소리("저녁" ≈ "처녀귀")까지 견주면 평소 말에 걸림
    // 어느 이름에도 없는 낱말은 이름이 아니라 그냥 말로 보고 뺌 ("주막 어디있더라" 의 "어디있더라")
    const known = subj.filter(s => s.txt || E.some(e => e.keys.some(key => hit(key, s))));
    unknown = subj.length - known.length;
    subj = known;
    partialTotal = subj.reduce((n, s) => n + s.cut.length, 0);
    if (subj.length && (partialTotal >= 2 || I.quest)) {
      for (const e of E) {
        if (e.type === 'map' && e.ref.area) continue;          // 지역 카드가 대신함
        let best = null;
        for (const key of e.keys) {
          if (!subj.every(s => hit(key, s))) continue;
          const ratio = Math.min(1, partialTotal / key.L);
          const sc = 50 + 40 * ratio + adj(e);
          if (!best || sc > best.score) best = { e, key, partial: ratio, score: sc };
        }
        if (best) cands.push(best);
      }
    }
  }

  // "인어장군 몬스터 뭐 나와": 몬스터 이름에 '몬스터 뭐 나와'를 물었으면 그 몬스터의 굴을 물은 것 ("굴"을 못 알아들은 받아쓰기)
  if (/몬스터\s*(뭐|뭘|머|모|몰|무슨)?\s*(나와|나오|나옴|있)/.test(t)) {
    for (const c of cands.slice()) if (c.e.type === 'mob') {
      const lair = REF_LAIR(c.e.name);
      if (lair) cands.push(Object.assign({}, c, { e: lair, score: c.score + 5 }));
    }
  }
  // 개체마다 가장 좋은 것 하나, 점수순
  const bestOf = new Map();
  for (const c of cands) { const b = bestOf.get(c.e); if (!b || c.score > b.score) bestOf.set(c.e, c); }
  const list = [...bestOf.values()].sort((a, b) => b.score - a.score);
  const top = list[0];
  out.domain = domain;

  const okPartial = direct || (domain > 0 && partialTotal >= 2 && unknown <= 1);
  // "주술사 마법 뭐 배워": 마법 이름 없이 직업만 말하면 그 직업이 배우는 마법을 레벨순으로
  const job = (I.spell || I.learn) && ['전사', '도적', '주술사', '도사'].find(j => toks.some(x => x.k === j || x.k.replace(PARTICLE, '') === j));
  if (job && !(top && top.e.type === 'spell' && top.exact)) {
    const when = s => { const h = s.how.find(h => h.g === job); return h.promo ? 1000 + h.promo : (h.lv || 1); };
    const sp = D.SP.spells.filter(s => (s.how || []).some(h => h.g === job) && REF.has('spell:' + s.id)).sort((a, b) => when(a) - when(b));
    if (sp.length) {
      out.kind = 'list'; out.title = job + ' 마법'; out.items = sp.map(s => REF.get('spell:' + s.id)); out.count = sp.length; out.accept = true;
      out.hint = {}; for (const s of sp) { const w = when(s); out.hint[s.id] = w > 1000 ? (w - 1000) + '차 승급 뒤' : '레벨 ' + w; }
      return out;
    }
  }
  // "용궁 퀘스트 알려줘": 퀘스트를 물었는데 걸린 게 퀘스트가 아니면(지역·NPC…) 그것과 얽힌 퀘스트를 찾음. 없으면 인터넷 검색으로 넘김
  if (I.quest && !(top && top.e.type === 'quest') && (top || said.length)) {
    const label = top ? top.e.name : said.join(' ');
    const qs = questsAbout(top && top.e, top ? null : said);
    // 평소 말을 듣는 중에는 까다롭게: 이름이 또렷이 들렸거나, 묻는 말투일 때만 ("이 퀘스트 진짜 짜증나네" 에 반응하지 않게)
    const asking = !!(I.how || I.where || I.reward || I.stat || I.when || I.ask);
    const clear = !!top && (top.exact || top.partial != null);
    const ok = direct || clear || (asking && (top ? true : said.length <= 2 && unknown <= 1));
    const nounish = said.length === 1 && said[0].length >= 2 && !/(네|다|어|아|지|요|까|냐|데|고|서|게|면|죠|야)$/.test(said[0]);     // "블랙드래곤" 은 되고 "짜증나네" 는 안 됨
    if (!qs.length) { out.kind = 'none'; out.webq = label + ' 퀘스트'; out.accept = direct || (!!top && !!top.exact) || (asking && !top && nounish); return out; }
    if (qs.length === 1) { out.kind = 'entity'; out.e = qs[0]; out.focus = focusOf('quest', I); out.alts = top ? [top.e] : []; out.how = 'related'; out.score = 100; out.accept = ok; return out; }
    out.kind = 'list'; out.title = label + ' 관련 퀘스트'; out.items = qs; out.count = qs.length; out.names = true; out.accept = ok; return out;
  }
  if (!top) {
    const whole = (type, title) => { out.kind = 'list'; out.title = title; out.items = E.filter(e => e.type === type); out.count = out.items.length; out.accept = direct || /뭐\s*있|뭐가\s*있|목록|종류|전부|리스트|다\s*알려|다\s*보여/.test(t); };
    if (I.event) { out.kind = 'events'; out.accept = true; }
    else if (I.job) { out.kind = 'jobs'; out.accept = true; }
    else if (I.ach && !unknown && !subj.length) whole('ach', '업적 · 칭호 목록');
    else if (I.quest && !unknown && !subj.length) whole('quest', '퀘스트 목록');
    else { out.accept = direct; if (said.length) out.webq = said.join(' '); }     // 직접 물었는데 없으면 "못 찾았어요" + 인터넷 검색
    return out;
  }
  if (top.partial != null) {
    const near = list.filter(c => c.score >= top.score - 6);
    if (near.length > 1 && top.partial < 0.99) {
      // 마을마다 하나씩 있는 사냥터("자호굴" → 고구려자호굴·부여자호굴·개주자호굴…)는 내 나라 것을 바로 보여 주고 나머지는 다른 결과로
      const tail = subj.map(s => s.snd).join('');
      const fam = I.npc ? [] : list.filter(c => c.e.type === 'area' && c.e.keys[0].s.endsWith(tail));
      const mine = ['고구려', '부여'].sort((a, b) => (b === opt.nation) - (a === opt.nation)).map(n => fam.find(c => c.e.keys[0].s === sound(n) + tail)).filter(Boolean);
      if (mine.length) {
        out.kind = 'entity'; out.e = mine[0].e; out.score = mine[0].score; out.focus = 'all'; out.how = 'family';
        out.alts = [...mine.slice(1), ...fam.filter(c => !mine.includes(c))].slice(0, 8).map(c => c.e);
        out.fam = fam.map(c => c.e);          // 길찾기: 마을마다 있는 같은 굴 모두 (출발지에서 가장 가까운 것을 고름. alts 는 화면에 8개만)
        out.accept = okPartial;
        return out;
      }
      out.kind = 'list'; out.items = list.slice(0, 60).map(c => c.e); out.count = list.length;
      out.accept = okPartial;
      return out;
    }
  }
  out.kind = 'entity'; out.e = top.e; out.score = top.score; out.focus = focusOf(top.e.type, I);
  out.alts = list.slice(1).filter(c => c.score >= top.score - 45).slice(0, 8).map(c => c.e);
  out.how = top.exact ? 'exact' : top.fuzzy != null ? 'fuzzy' : 'partial';
  if (direct) out.accept = true;
  else if (top.exact) out.accept = domain > 0 || (I.ask && top.key.L >= 3) || top.key.L / f.length >= 0.6;
  else if (top.fuzzy != null) out.accept = (domain > 0 && (top.fuzzy <= 1 || top.key.L >= 6)) || (top.key.L >= 4 && top.key.j.length >= fj.length * 0.8);   // 뒤 조건: 이름만 말했는데 한두 글자 틀린 경우
  else out.accept = okPartial;
  return out;
}
/* ---------- 공식 디스코드 글 (data/discord.json) ----------
   운영자가 바람의나라 리파인 공식 디스코드에 올린 업데이트 내역·공지·이용 규칙·콘텐츠 소개를 모아 둔 자료.
   글마다 제목·날짜(한국 시간)·줄(머리말 + 내용)로 풀어 두고 낱말로 찾는다. 도감보다 소식이 빠르므로 "패치·바뀐 것·공지"는 여기서 답하고,
   AI에게 물을 때도 이 글에서 질문과 얽힌 줄을 뽑아 근거로 준다 (인터넷에는 옛 바람의나라 글이 대부분이라). */
const NEWS = J.news = { posts: [], asOf: '' };
const NEWS_CH = { '업데이트내역': 'up', '공지사항': 'no', '서버이용규칙': 'ru' };
const NEWS_KO = J.NEWS_KO = { up: '업데이트 내역', no: '공지사항', ru: '서버 이용 규칙', co: '리파인 콘텐츠 소개' };
const flat = s => String(s ?? '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
const STAMP = /\s*\d{4}년 \d{1,2}월 \d{1,2}일 [월화수목금토일]요일(?: (?:오전|오후) \d{1,2}:\d{2})?/g;      // 고친 글에 붙는 날짜 꼬리표
function buildNews(DC) {
  NEWS.posts = []; NEWS.asOf = '';
  if (!DC || !Array.isArray(DC.channels)) return;
  const kst = s => { const t = new Date(s).getTime(); return isNaN(t) ? '' : new Date(t + 9 * 36e5).toISOString(); };
  for (const c of DC.channels) {
    const ch = NEWS_CH[c.name] || (c.thread ? 'co' : '');
    if (!ch || !Array.isArray(c.messages)) continue;
    for (const m of c.messages) {
      const at = kst(m && m.at);
      const raw = String((m && m.t) || '').replace(STAMP, '').split('\n').map(s => s.trim()).filter(s => s && !/^[-─=_]{5,}$/.test(s));
      if (!at || !raw.length) continue;
      const first = raw[0].replace(/^#\s*/, '').replace(/,$/, '').replace(/^[^0-9a-zA-Z가-힣\[(]+/, '').trim();
      let title;
      if (ch === 'up') { if (/업데이트/.test(first) && first.length <= 40) { title = first; raw.shift(); } else title = `추가 수정 (${+at.slice(5, 7)}/${+at.slice(8, 10)})`; }
      else if (first.length <= 34 && raw.length > 1) { title = first.replace(/^\[공지\]\s*/, '').replace(/^\[(.+)\]$/, '$1'); raw.shift(); }
      else title = ch === 'co' ? String(c.name) : clip(first, 30);
      const lines = []; let h = '';
      raw.forEach((s, i) => {
        const hd = /^\[([^\]]{1,20})\]$/.exec(s);
        if (hd) { h = hd[1]; return; }
        const bullet = s.startsWith('- ');
        if (!bullet && s.length <= 22 && !/[.!?다요]$/.test(s) && /^- /.test(raw[i + 1] || '')) { h = s.replace(/[:：]$/, ''); return; }      // 옛 글의 머리말 ("동행자", "전투·마법")
        const body = (bullet ? s.slice(2) : s).trim();
        if (body) lines.push({ h, s: body.slice(0, 400), k: flat(body), hk: flat(h) });
      });
      if (!lines.length) continue;
      NEWS.posts.push({ ch, th: ch === 'co' ? String(c.name) : '', at, d: at.slice(0, 10), title: title || NEWS_KO[ch], lines, tk: flat(title), k: flat(title) + ' ' + lines.map(l => l.hk + l.k).join(' ') });
    }
  }
  NEWS.posts.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));      // 새 글 먼저
  NEWS.posts.forEach((p, i) => { p.i = i; });
  NEWS.asOf = kst(DC.exported).slice(0, 10) || (NEWS.posts[0] ? NEWS.posts[0].d : '');
}
const NEWS_Q = /패치|폐치|페치|팻치|(최근|이번|요번|어제|오늘|지난)\s*캐치|캐치\s*(내역|노트|뭐)|업데이트|업뎃|밸런스|밸패|너프|상향|하향|버프\s*(됐|된|됨|먹)|바뀌|바뀐|바꼈|변경|공지|규칙|제재|운영\s*정책/;
const NEWS_SKIP = /^(패치|업데이트|업뎃|밸런스|밸패|너프|상향|하향|버프|바뀌|바뀐|바뀜|바꼈|변경|공지|규칙|이용규칙|운영정책|제재|기준|올라왔|올라온|올렸|올린|나왔|나온|뭐했|떴어|떴나|떴냐)|^(내역|내용|노트|기록|사항|최근|최신|요즘|요새|이번|저번|지난|오늘|어제|새로|새로운|수정|수정된|공식|디스코드|디코|리파인|리리파인|바람의나라|바람|게임|서버|관련|관련된|대한|대해|된|됐어|됐나|됐냐|됐지|있어|있나|있냐|있었어|했어|했나|했냐|했지|자세히|정리|정리해|정리해줘)$/;
/* 글에서 "무엇에 대한 말인지"를 나타내는 낱말만 남김 (묻는 말·조사·패치란 말은 뺌).
   끝 글자가 조사처럼 보여도 그 낱말이 공식 글에 그대로 나오면 떼지 않는다 ("매크로"의 "로", "윤도"의 "도") */
NEWS.count = w => { const k = flat(w); let n = 0; if (k.length >= 2) for (const p of NEWS.posts) for (const l of p.lines) if (l.k.includes(k)) n++; return n; };
NEWS.words = text => String(text || '').toLowerCase().replace(WAKE, ' ').replace(/[^a-z0-9가-힣\s]/g, ' ').split(/\s+/).filter(Boolean)
  .map(w => {
    const c = w.replace(PARTICLE, '');
    if (c === w || c.length < 2) return w;
    const nw = NEWS.count(w);
    return nw && nw >= NEWS.count(c) * 0.6 ? w : c;          // "헬파이어는"(2줄) < "헬파이어"(20줄) → 조사를 뗌, "매크로" = "매크" → 그대로 둠
  })
  .filter(w => { const k = nk(w); return k.length >= 2 && !isStop(k) && !isDemo(k) && !NEWS_SKIP.test(w); });
/* 낱말이 여럿인데 한 줄에 다 든 글이 없으면, 가장 드물게 나오는 낱말 하나로 찾음 (도감에도 없는 말의 "혹시 이건가요") */
NEWS.loose = words => {
  const hits = NEWS.search(words);
  if (hits.length || words.length < 2) return { hits, words };
  const rare = words.map(w => [w, NEWS.count(w)]).filter(x => x[1] > 0).sort((a, b) => a[1] - b[1])[0];
  return rare ? { hits: NEWS.search([rare[0]]), words: [rare[0]] } : { hits: [], words };
};
/* 낱말이 모두 든 줄(머리말 포함)을 글별로 → [{ p: 글, lines: 맞은 줄, rank }] 새 글 먼저 */
NEWS.search = (words, o = {}) => {
  const ws = [...new Set((words || []).map(flat).filter(w => w.length >= 2))];
  if (!ws.length) return [];
  const out = [];
  for (const p of NEWS.posts) {
    if (o.ch && !o.ch.includes(p.ch)) continue;
    let lines = p.lines.filter(l => ws.every(w => l.k.includes(w) || l.hk.includes(w))), rank = 2;
    if (!lines.length && ws.every(w => p.tk.includes(w))) lines = p.lines.slice(0, 8);                       // 제목에 든 말
    if (!lines.length && ws.length > 1 && ws.every(w => p.k.includes(w))) { lines = p.lines.filter(l => ws.some(w => l.k.includes(w) || l.hk.includes(w))); rank = 1; }      // 한 글 안에 흩어져 있음
    if (lines.length) out.push({ p, lines, rank });
  }
  return out.sort((a, b) => b.rank - a.rank || a.p.i - b.p.i);
};
NEWS.latest = (ch, n) => NEWS.posts.filter(p => p.ch === ch).slice(0, n).map(p => ({ p, lines: p.lines, rank: 2 }));
/* AI에게 근거로 줄 글: 질문의 낱말이 든 줄을 드문 낱말·새 글 먼저 골라, 글별로 날짜와 함께 적는다 → { text, posts } */
NEWS.context = (text, extra, base, max = 4800) => {      // base: 지금 화면에 띄워 둔 글([{ p, lines }]) — 이어 묻는 말이면 그것부터 넣음
  const out = { text: '', posts: [] };
  if (!NEWS.posts.length) return out;
  const ws = [...new Set([...NEWS.words(text), ...(extra || [])].map(flat).filter(w => w.length >= 2))];
  let picks = [];
  for (const h of base || []) for (const l of h.lines) picks.push([h.p, l, 99]);
  if (ws.length) {
    const all = [];
    for (const p of NEWS.posts) for (const l of p.lines) all.push([p, l]);
    const idf = ws.map(w => Math.log(1 + all.length / (1 + all.reduce((n, x) => n + (x[1].k.includes(w) ? 1 : 0), 0))));
    for (const [p, l] of all) {
      let s = 0;
      ws.forEach((w, i) => { s += l.k.includes(w) ? idf[i] : l.hk.includes(w) ? idf[i] * 0.5 : p.tk.includes(w) ? idf[i] * 0.3 : 0; });
      if (s > 0) picks.push([p, l, s]);
    }
    picks.sort((a, b) => b[2] - a[2] || a[0].i - b[0].i);
  } else if (!picks.length && NEWS_Q.test(String(text || ''))) for (const h of NEWS.latest('up', 2)) for (const l of h.lines) picks.push([h.p, l, 1]);
  const by = new Map(); let used = 0;
  for (const [p, l] of picks) {
    const n = l.s.length + l.h.length + 8;
    if (used + n > max) break;
    used += n;
    if (!by.has(p)) by.set(p, new Set());
    by.get(p).add(l);
  }
  if (!by.size) return out;
  out.posts = [...by.keys()];                    // 잘 맞는 글부터
  out.text = [...by.keys()].sort((a, b) => a.i - b.i).map(p => `■ ${p.d} ${NEWS_KO[p.ch]}${p.th ? ' · ' + p.th : ''} 「${p.title}」\n` + p.lines.filter(l => by.get(p).has(l)).map(l => `- ${l.h ? '[' + l.h + '] ' : ''}${l.s}`).join('\n')).join('\n');
  return out;
};
/* 들은 말이 패치·공지를 묻는 말이면 공식 디스코드 글에서 답을 만든다. 아니면 null (원래 풀이를 그대로 씀) */
function newsOf(r, opt) {
  if (!NEWS.posts.length || r.kind === 'command' || !r.text || !NEWS_Q.test(r.text)) return null;
  const t = r.text, I = r.I || {}, direct = !!opt.direct || !!r.woke;
  let words = NEWS.words(t);
  // 이름을 또렷이 말했으면("삼매진화 패치") 그 이름으로, 가리키기만 했으면("그거 너프됐어?") 방금 본 것으로 찾음
  const named = r.kind === 'entity' && r.e && ['exact', 'follow', 'fuzzy'].includes(r.how) ? r.e : null;
  const seen = !named && !words.length && opt.ctx && opt.ctx.e && t.split(' ').some(w => isDemo(nk(w))) ? opt.ctx.e : null;
  const e = named || seen;
  const rules = /규칙|제재|운영\s*정책/.test(t), notice = /공지/.test(t);
  const asking = !!(I.ask || I.stat || I.when || /내역|내용|노트|기록|목록|보여/.test(t));
  const out = { raw: r.raw, text: t, woke: r.woke, I, kind: 'news', accept: false };
  if (!e && !words.length) {
    out.mode = 'latest'; out.ch = rules ? 'ru' : notice ? 'no' : 'up';
    out.hits = NEWS.latest(out.ch, out.ch === 'up' ? 3 : 6);
    out.accept = direct || asking;
    return out.hits.length ? out : null;
  }
  const ch = rules ? ['ru', 'no'] : notice ? ['no', 'ru'] : null;
  // 먼저 말한 낱말 그대로 찾고("윤도 합성 패치"), 없으면 도감 이름으로 찾음 (받아쓰기가 틀렸거나 줄임말로 말한 경우)
  let hits = words.length ? NEWS.search(words, { ch }) : [];
  if (!hits.length && e) { hits = NEWS.search([e.name], { ch }); words = [e.name]; }
  if (!hits.length && (rules || notice) && !e && words.length) { hits = NEWS.search(words); }      // 규칙·공지 글에 없으면 업데이트 내역까지
  if (!hits.length) return null;                 // 글이 없으면 원래대로 (도감 카드나 AI)
  out.mode = 'find'; out.q = words.join(' '); out.hits = hits; out.e = e || null;
  out.accept = direct || asking || (!!named && !!r.accept);
  return out;
}

J.focusOf = focusOf; J.fuzzyIn = fuzzyIn; J.jamo = jamo; J.sound = sound;
/* 인식기에 미리 알려 줄 바람의나라 낱말 [낱말, 가중치] — 자주 묻는 종류부터 (기기 내장 인식의 낱말 가중치에 씀) */
J.vocab = () => {
  const out = [], add = (t, b) => { t = String(t || '').trim(); if (t.length >= 2 && t.length <= 20) out.push([t, b]); };
  ['퀘스트', '왕퀘', '몬스터', '드랍', '승급', '경험치', '조합', '재료', '패치', '업데이트', '공지', '너프'].forEach(t => add(t, 6));
  const tails = new Set();
  for (const e of E) if (e.type === 'area') for (const p of ['고구려', '부여']) if (e.name.startsWith(p) && e.name.length > p.length + 1) tails.add(e.name.slice(p.length));
  for (const e of E) if (e.type === 'quest') { add(e.name, 8); const core = e.name.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s*(임무|퀘스트)$/, '').trim(); if (core !== e.name) add(core, 7); }
  tails.forEach(t => add(t, 8));
  for (const e of E) if (e.type === 'event' || e.type === 'job') add(e.name, 6);
  for (const e of E) if (e.type === 'spell') add(e.name, 7);
  const tl = [...tails];
  for (const e of E) if (e.type === 'area' && !tl.some(t => e.name !== t && e.name.endsWith(t))) add(e.name, 6);
  for (const e of E) if (e.type === 'npc') add(e.name, 5);
  for (const e of E) if (e.type === 'mob') add(e.name, 5);
  for (const e of E) if (e.type === 'item') add(e.name, 4);
  return out;
};
J.result = (type, id, focus) => { const e = J.get(type, id); return e ? { kind: 'entity', e, focus: focus || 'all', alts: [], accept: true, raw: '' } : null; };

/* ---------- 한 줄 답 (화면 맨 위 요약 + 음성으로 읽을 말) ---------- */
const iname = i => D.N.i[i] || (D.N.x && D.N.x[i]) || '';
const names = (ids, f, n = 3) => ids.slice(0, n).map(f).filter(Boolean).join(', ') + (ids.length > n ? ` 등 ${ids.length}종` : '');
J.mobAreas = m => {                    // 몬스터가 나오는 곳을 지역 이름으로 묶음 → [[지역, 맵 수]]
  const g = new Map();
  for (const nm of m.maps) { const b = baseOf(nm); g.set(b, (g.get(b) || 0) + 1); }
  return [...g];
};
J.say = r => {
  const N = D.N;
  if (r.kind === 'news') {
    const md = p => `${+p.d.slice(5, 7)}월 ${+p.d.slice(8, 10)}일`;
    const h0 = r.hits[0], p0 = h0.p, two = ls => ls.slice(0, 2).map(l => l.s).join(' ');
    if (r.mode === 'post') return clip(`${md(p0)} ${NEWS_KO[p0.ch]}, ${p0.title}. ${two(p0.lines)}`, 260);
    if (r.mode === 'latest') {
      if (r.ch === 'up') { const hs = [...new Set(p0.lines.map(l => l.h).filter(Boolean))]; return clip(`가장 최근 업데이트는 ${md(p0)}입니다. ${hs.length ? hs.slice(0, 5).join(', ') + ' 쪽이 바뀌었어요. ' : ''}${two(p0.lines)}`, 280); }
      if (r.ch === 'no') return clip(`가장 최근 공지는 ${md(p0)}에 올라왔어요. ${p0.title}. ${two(p0.lines)}`, 280);
      return clip(`공식 디스코드의 서버 이용 규칙입니다. ${two(p0.lines)}`, 280);
    }
    const n = r.hits.reduce((a, h) => a + h.lines.length, 0);
    return clip(`공식 디스코드에 ${r.q} 내용이 글 ${r.hits.length}개, ${n}줄 있어요. 가장 최근은 ${md(p0)}. ${two(h0.lines)}`, 300);
  }
  if (r.kind === 'none') return r.webq ? `도감에는 ${r.webq} 내용이 없어요. 인터넷에서 찾아볼 수 있어요.` : '도감에서 찾지 못했어요. 이름을 조금 더 정확히 말해 주세요.';
  if (r.kind === 'list' && r.names) return `${josa(r.title, '은/는')} ${r.items.slice(0, 4).map(e => e.name).join(', ')}${r.count > 4 ? ' 등 ' + r.count + '개' : ''}입니다. 골라 주세요.`;
  if (r.kind === 'list') return r.title ? `${r.title}입니다. 모두 ${r.count}개예요.` : `비슷한 이름이 ${r.count}개 있어요. 골라 주세요.`;
  if (r.kind === 'hunt') return huntSay(r);
  if (r.kind === 'nav') return navSay(r);
  if (r.kind === 'navhelp') return '어디로 갈까요? 여우굴 가는 길처럼, 갈 곳 이름과 함께 말해 주세요.';
  if (r.kind === 'xpcost') return xcSay(r);
  if (r.kind === 'mybase') return '기본 체력·마력을 기억해 둘게요.';
  if (r.kind === 'events') return '지금 열려 있거나 곧 열리는 행사입니다.';
  if (r.kind === 'jobs') return '직업별 승급 기준입니다.';
  if (r.kind !== 'entity') return '';
  const e = r.e, x = e.ref, fo = r.focus;
  const offNote = e.off ? ' 지금은 게임에서 이용할 수 없는 콘텐츠예요.' : '';
  switch (e.type) {
    case 'quest': {
      const d = x.d;
      if (!d) return clip(`${x.n}. ${x.st.map(s => s.g).join(', ')}.`, 240) + offNote;
      const p = [x.n + '.'];
      const st = d.start || {};
      if (fo === 'reward') {
        const rw = []; let exp = 0, gold = 0; const its = [];
        for (const s of d.steps) { const w = s.reward; if (!w) continue; if (typeof w.exp === 'number') exp += w.exp; else if (w.exp) rw.push('경험치 ' + w.exp); if (typeof w.gold === 'number') gold += w.gold; (w.items || []).forEach(([i, c]) => its.push(iname(i) + (c > 1 ? ' ' + c + '개' : ''))); (w.ach || []).forEach(a => rw.push('칭호 ' + a.t)); }
        if (exp) rw.unshift('경험치 ' + fmt(exp)); if (gold) rw.push(fmt(gold) + '전'); if (its.length) rw.push(its.slice(0, 4).join(', '));
        p.push(rw.length ? '보상은 ' + rw.join(', ') + '.' : '보상 정보가 따로 없어요.');
        return clip(p.join(' '), 260) + offNote;
      }
      if (st.how) p.push(st.how);
      else if (st.npc || st.map) p.push(`${st.map ? st.map + '의 ' : ''}${N.p[st.npc] || D.qpn[st.npc] || 'NPC'}에게서 시작합니다.`);
      if (d.req && d.req.length) p.push('조건은 ' + d.req.join(', ') + '.');
      const work = d.steps.filter(s => s.s !== 0);
      const main = work.length ? work : d.steps;
      if (main.length <= 2) p.push(main.map(s => s.do).join(' '));
      else p.push(`모두 ${d.steps.length}단계입니다. 먼저, ${d.steps[0].do}`);
      return clip(p.join(' '), 280) + offNote;
    }
    case 'item': {
      const rc = x.cr && D.IT.recipes[x.cr[0]];
      if (fo === 'recipe') {
        if (rc) return clip(`${x.n} 조합 재료는 ${rc.c.map(([i, n]) => `${iname(i)} ${n}개`).join(', ')}. 성공 확률 ${rc.p}퍼센트${rc.w ? ', ' + rc.w + '에서 만듭니다' : ''}.`, 260) + offNote;
        if (x.mt) return `${josa(x.n, '은/는')} 만드는 조합법이 없고, ${names(x.mt, k => iname(D.IT.recipes[k].s[0][0]))} 조합의 재료로 쓰입니다.` + offNote;
      }
      const get = [];
      if (x.sh) { const min = Math.min(...x.sh.map(s => s[1])); get.push(`상점에서 ${fmt(min)}전에 팝니다. ${N.p[x.sh[0][0]] || '상인'}${x.sh.length > 1 ? ' 등 ' + x.sh.length + '곳' : ''}.`); }
      if (x.dr) get.push(`${josa(names(x.dr, i => N.m[i]), '이/가')} 떨어뜨립니다.`);
      if (rc) get.push(`조합으로 만들 수 있습니다. 재료는 ${rc.c.map(([i, n]) => `${iname(i)} ${n}개`).join(', ')}.`);
      if (x.src) get.push(x.src.slice(0, 2).join('. ') + '.');
      if (fo === 'recipe') return clip(`${josa(x.n, '은/는')} 조합으로 만드는 물건이 아니에요. ` + get.join(' '), 280) + offNote;
      if (fo === 'get') return clip(`${x.n}. ` + (get.length ? get.join(' ') : '얻는 방법 정보가 없어요.'), 280) + offNote;
      const head = `${x.n}. ${x.t}. ${x.e.slice(0, 4).join(', ')}${x.e.length ? '.' : ''}${x.q.length ? ' 조건은 ' + x.q.join(', ') + '.' : ''}`;
      return clip(fo === 'stat' ? head : head + ' ' + (get[0] || ''), 280) + offNote;
    }
    case 'mob': {
      const areas = J.mobAreas(x);
      const where = areas.length ? `${areas.slice(0, 3).map(a => a[0]).join(', ')}${areas.length > 3 ? ' 등 ' + areas.length + '개 지역' : ''}에 나옵니다.` : '나오는 곳 정보가 없어요.';
      const drop = x.rw ? `처치 보상이 따로 있습니다.` : x.dr && x.dr.length ? `떨어뜨리는 물건은 ${names(x.dr, iname, 5)}.` : '떨어뜨리는 물건이 없어요.';
      if (fo === 'where') return clip(`${josa(x.n, '은/는')} ${where}`, 240);
      if (fo === 'drop') return clip(`${x.n}. ${drop}`, 240);
      const hp = x.hr ? `체력 ${J.kn(x.hr[0])}에서 ${J.kn(x.hr[1])}` : `체력 ${J.kn(x.hp)}`;
      const xp = x.xr ? '' : `, 경험치 ${J.kn(Math.floor(x.x * J.XMUL.lo))}`;
      return clip(`${x.n}. ${hp}${xp}${x.tg && x.tg.length ? ', ' + x.tg.slice(0, 3).join(' ') : ''}. ${where}`, 260);
    }
    case 'spell': {
      const how = x.how || [];
      const learn = how.length ? how.slice(0, 3).map(h => `${h.g} ${h.promo ? h.promo + '차 승급 뒤' : '레벨 ' + (h.lv || 1)}`).join(', ') + '에 배웁니다.' : '배우는 방법 정보가 없어요.';
      if (fo === 'learn') return clip(`${x.n}. ${learn}${how[0] && how[0].npc ? ' ' + (N.p[how[0].npc] || '') + '에게 배웁니다.' : ''}`, 240) + offNote;
      return clip(`${x.n}. ${x.tip.split('\n')[0]} ${x.cost && x.cost.length ? x.cost.join(', ') + ' 소모.' : ''} ${learn}`, 280) + offNote;
    }
    case 'npc': {
      if (fo === 'sell') return x.sell ? clip(`${josa(x.n, '은/는')} ${names(x.sell.map(s => s[0]), iname, 5)}을 팝니다.`, 240) : `${josa(x.n, '은/는')} 물건을 팔지 않아요.`;
      const loc = x.loc || [];
      return clip(`${josa(x.n, '은/는')} ${loc.length ? `${loc[0][0]}${loc.length > 1 ? ' 등 ' + new Set(loc.map(l => l[0])).size + '곳' : ''}에 있습니다.` : '위치 정보가 없어요.'}${x.role ? ' ' + x.role + '.' : ''}`, 220) + offNote;
    }
    case 'area': case 'map': {
      const mobs = J.areaMobs(e), npcs = [...new Set(J.areaNpcs(e).map(n => n[0]))];
      const what = mobs.length ? `${josa(names(mobs, i => N.m[i], 4), '이/가')} 나옵니다.` : npcs.length ? `${josa(npcs.slice(0, 3).map(i => N.p[i]).filter(Boolean).join(', ') + (npcs.length > 3 ? ` 등 ${npcs.length}명` : ''), '이/가')} 있는 곳입니다.` : '도감에 몬스터와 NPC가 적혀 있지 않은 곳이에요.';
      return clip(`${x.n}. ${what}`, 220) + offNote;
    }
    case 'ach': return clip(`${x.n}. ${x.st.map(s => `${s.t}${s.b.length ? ', ' + s.b.join(' ') : ''}`).join('. ')}.`, 260);
    case 'job': return `${x.n} 승급은 ${x.rows.map(r => `${r.t}차 ${r.n}`).join(', ')} 순서입니다.`;
    case 'event': return clip(`${x.n}. ${x.dated ? `${x.s}부터 ${x.e}까지. ` : (x.w ? x.w + '. ' : '')}${x.d}`, 280) + offNote;
  }
  return e.name;
};
J.areaMobs = e => {
  const W = D.W, set = new Set();
  const ks = e.type === 'map' ? [e.ref.k] : e.ref.maps;
  for (const k of ks) for (const id of (W.maps[k].m || [])) set.add(id);
  return [...set];
};
J.areaNpcs = e => {                    // [npcId, x, y, 맵 이름]
  const W = D.W, out = [], seen = new Set();
  const mine = e.type === 'map' ? new Set([e.ref.n]) : new Set(e.ref.names);
  const ks = e.type === 'map' ? [e.ref.k] : e.ref.maps;
  for (const k of ks) for (const [id, x, y, mp] of (W.maps[k].p || [])) {
    if (mp && mine.size && !mine.has(mp)) continue;
    const key = id + '|' + (mp || '');
    if (seen.has(key)) continue;
    seen.add(key); out.push([id, x, y, mp || '']);
  }
  return out;
};
// 가는 길을 물었는데 클래식 지도에 없는 곳이면 도감 카드를 그대로 보여 주고 한마디 덧붙임 (navLate 가 navNote 를 달아 둠)
{ const core = J.say; J.say = r => { const s = core(r); return r && r.navNote ? `${s} ${r.navNote}` : s; }; }
})();
