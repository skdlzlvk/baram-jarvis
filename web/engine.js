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
const josa = J.josa = (w, pair) => { const [a, b] = pair.split('/'); return w + (hasJong(String(w)) ? a : b); };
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

J.load = async () => {
  const get = async (f, optional) => {
    try { const r = await fetch('data/' + f, { cache: 'no-store' }); if (!r.ok) throw new Error(f); return await r.json(); }
    catch (err) { if (optional) return null; throw new Error(f); }
  };
  const [N, IT, SP, W, Q, A, NT, JB, ART] = await Promise.all([
    get('names.json'), get('items.json'), get('spells.json'), get('world.json'), get('quests.json'), get('ach.json'),
    get('notice.json', 1), get('jobs.json', 1), get('art.json', 1)]);
  Object.assign(D, { N, IT, SP, W, Q, A, NT, JB, ART: ART || { icon: {}, wear: {} } });
  try {   // 막힌 콘텐츠 목록과 경험치 배율은 도감 코드 안에 있어 글자로 찾아 읽는다. 못 읽으면 기본값
    const t = await (await fetch('data/dogam-app.js.txt', { cache: 'no-store' })).text();
    const m = /const BLK = (\{.*?\});/.exec(t);
    if (m) BLK = JSON.parse(m[1]);
    const x = /const XMUL = \{\s*lo:\s*(\d+),\s*hi:\s*(\d+)\s*\}/.exec(t);
    if (x) J.XMUL = { lo: +x[1], hi: +x[2] };
  } catch (err) { /* 기본값 */ }
  build();
  J.ready = true;
  return { asOf: NT && NT.today, count: E.length };
};

function build() {
  E.length = 0; REF.clear();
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
  for (const [nm, k] of Object.entries(W.alias)) put(baseOf(nm), k, nm);
  D.areas = new Map();
  for (const [nm, a] of areas) {
    if (nm === '기타') continue;                                   // 도감의 "그 밖의 맵" 묶음: 찾을 이름이 아님
    if (a.names.size <= 1 && W.alias[nm] != null) continue;      // 맵 하나뿐이면 맵 카드로 충분
    const ref = { n: nm, maps: [...a.maps], names: [...a.names] };
    D.areas.set(nm, ref);
    addE('area', nm, nm, ref);
  }
  for (const [nm, k] of Object.entries(W.alias)) {
    const b = baseOf(nm);
    const e = addE('map', nm, nm, { n: nm, k, area: D.areas.has(b) && b !== nm ? b : null });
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

/* ---------- 말 풀이 ---------- */
const WAKE = /(자비스|쟈비스|자비쓰|자비수|재비스|저비스|jarvis|javis)(야|아)?/gi;
J.hasWake = t => { WAKE.lastIndex = 0; return WAKE.test(String(t)); };
const SLANG = [
  [/퀘(?!스트)/g, ' 퀘스트 '], [/([가-힣])(퀘스트|몬스터|이벤트)/g, '$1 $2'], [/(드랍|드롭|보스)템/g, '$1 아이템 '], [/(^|\s)템(?=$|\s|[은는이가을를도])/g, '$1아이템'],
  [/몹/g, ' 몬스터 '], [/렙/g, '레벨'], [/어케|어캐|우케|어떠케|어떡케/g, '어떻게'], [/스텟/g, '스탯'],
];
const IR = {
  quest: /퀘스트|임무|의뢰/,
  how: /어떻게|어떡|방법|하는\s*법|깨는|깨지|깨야|깨려|공략|순서|진행/,
  where: /어디|어딨|어딧|위치|장소|어느\s*맵|어느\s*사냥터/,
  drop: /드랍|드롭|떨구|떨궈|떨어뜨|떨어트|떨어져|뭐\s*나와|뭐\s*나오|뭘\s*줘|뭐\s*줘|뭐\s*주/,
  get: /얻|구해|구하|구할|구함|파는|팔아|팔지|파냐|파나|판매|사야|사지|사는\s*곳|살\s*수|획득|입수|먹어|먹지|먹을|먹는|나와|나오|나옴|누가\s*(줘|주|드랍|드롭|떨|팔)|누구한테/,
  recipe: /조합|재료|만들|만드|제작|제조/,
  stat: /옵션|능력치|스탯|효과|성능|정보|뭐야|뭐임|뭐지|뭔데|뭐냐|무슨|어때|설명|알려|가르쳐/,
  spell: /마법|스킬|기술|주문/,
  learn: /배우|배워|배움|습득/,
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
const PART_ONLY = /^(은|는|이|가|을|를|의|에|에서|에게|한테|도|만|로|으로|랑|이랑|하고|과|와|요|야|이야|은요|는요|이요|에는|에선|에도|이나|나)$/;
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
const MISHEARD = /([가-힣])(깨|께|케|쾌)(?=\s|$)/g;      // "왕퀘"를 "왕깨·왕께·왕케"로 받아쓴 경우
const NOT_QUE = /(함께|어깨|참깨|들깨|상쾌|유쾌|통쾌|어케|이케|어떠케)$/;

const COMMANDS = [
  ['close', /^(닫아|닫아줘|닫어|접어|접어줘|됐어|됐다|그만|들어가|치워|치워줘|닫기)$/],
  ['next', /^(다음|다음거|다음꺼|다른거|다른거보여줘|다음결과)$/],
  ['back', /^(뒤로|뒤로가|뒤로가기|이전|이전으로)$/],
  ['mute', /^(조용히|조용히해|음소거|말하지마)$/],
  ['repeat', /^(다시말해|다시말해줘|다시읽어줘|읽어줘|다시)$/],
  ['open', /^(펼쳐|펼쳐줘|열어|열어줘|크게)$/],
  ['web', /^(검색해|검색해줘|검색해봐|인터넷검색|인터넷검색해줘|인터넷에서찾아줘|인터넷에서찾아봐|찾아봐|네이버검색|네이버에서찾아줘)$/],
];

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
  const r = understand(raw, opt);
  if (r.kind === 'entity' || r.kind === 'command' || !r.text) return r;
  // 못 찾았으면 "퀘"를 잘못 받아쓴 말일 수 있음: "왕깨 어떻게 하지" → "왕 퀘스트 어떻게 하지"
  const fixed = r.text.replace(MISHEARD, (m, a, b, i, s) => NOT_QUE.test(s.slice(0, i + m.length)) ? m : a + ' 퀘스트');
  if (fixed === r.text) return r;
  const r2 = understand(fixed, Object.assign({}, opt, { direct: opt.direct || r.woke }));
  if (r2.kind !== 'entity' || r2.e.type !== 'quest') return r;
  r2.raw = r.raw; r2.woke = r.woke;
  return r2;
};
function understand(raw, opt) {
  let t = String(raw || '').toLowerCase().trim();
  const woke = J.hasWake(t);
  t = t.replace(WAKE, ' ');
  for (const [re, to] of SLANG) t = t.replace(re, to);
  t = t.replace(/[^a-z0-9가-힣\s?]/g, ' ').replace(/\s+/g, ' ').trim();
  const direct = !!opt.direct || woke;
  const out = { raw: String(raw || ''), text: t, woke, kind: 'none', accept: false, I: {} };
  if (!t) return out;
  const whole = nk(t);
  for (const [cmd, re] of COMMANDS) if (re.test(whole)) { out.kind = 'command'; out.cmd = cmd; out.accept = true; return out; }

  const I = out.I; let domain = 0;
  for (const k in IR) if (IR[k].test(t)) { I[k] = true; if (k !== 'ask') domain++; }
  const toks = t.replace(/\?/g, ' ').split(' ').map(w => ({ k: nk(w) })).filter(x => x.k);
  let f = ''; const starts = new Set(), ends = new Set();
  for (const x of toks) { x.s = f.length; starts.add(f.length); f += x.k; x.e = f.length; ends.add(f.length); }
  if (!f) return out;
  const tokenAt = p => toks.find(x => p >= x.s && p < x.e);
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
          && (direct || toks.length === 1 || !(tk && STOP.test(tk.k)));      // "어떻게 깨" 의 "깨" 처럼 흔한 말과 같은 짧은 이름은 건너뜀
      }
      if (ok) hit = p;                       // 뒤쪽 것이 남는다 (우리말은 뒤에 오는 말이 중심)
      p = f.indexOf(key.k, p + 1);
    }
    if (hit < 0) continue;
    cands.push({ e, key, pos: hit, end: hit + key.L, exact: true, score: 100 + Math.min(key.L, 10) * 3 - (key.alias ? 2 : 0) + hit / f.length * 2 + adj(e) });
  }
  // 더 긴 이름에 덮인 짧은 이름은 버림
  cands = cands.filter(a => !cands.some(b => b.e !== a.e && (b.end - b.pos) > (a.end - a.pos) && b.pos <= a.pos && b.end >= a.end));

  // 1-1) 이어 묻는 말: 이름 없이 가리키기만 했으면 방금 본 것에서 찾음
  if (opt.ctx && followUp(opt.ctx, { t, toks, I, domain, direct, cands, tokenAt }, out)) { out.domain = domain; return out; }

  // 2) 받아쓰기가 한두 글자 틀렸을 때: 자모 단위로 가장 가까운 이름
  const fj = jamo(f);
  if (!cands.length && (direct || domain > 0 || I.ask || f.length <= 10)) {
    // 소리 열쇠로 견줌. 낱말 첫머리에서 시작하는 것만 본다 (말 한가운데의 우연한 닮음을 막음)
    //   소리가 닮았더라도 글자(자모)까지 너무 다르면 버린다: "진짜"가 "친자호"로 붙는 것을 막음
    const wins = toks.map((x, i) => isStop(x.k) ? null : { s: sound(toks.slice(i, i + 4).map(y => y.k).join('')), j: jamo(toks.slice(i, i + 4).map(y => y.k).join('')) }).filter(Boolean);
    // 두 글자 이름("귀환"→"귀한")은 묻는 내용이 그 종류를 가리킬 때만, 낱말 하나와 통째로 견줌
    const two = toks.filter(x => !isStop(x.k)).map(x => x.k.replace(PARTICLE, '')).filter(k => k.length === 2).map(k => ({ s: sound(k), j: jamo(k) }));
    for (const e of E) {
      if (e.type === 'map' && e.ref.area) continue;            // 번호 붙은 맵은 지역 카드가 대신함
      for (const key of e.keys) {
        const lim = Math.max(2, Math.floor(key.j.length * 0.34));          // 자모로 이만큼까지만 달라도 됨
        if (key.L === 2 && !key.alias && two.length && ((e.type === 'spell' && (I.spell || I.learn)) || (e.type === 'mob' && (I.mob || I.kill || I.drop)) || (e.type === 'quest' && I.quest))) {
          if (two.some(t => Math.abs(t.s.length - key.s.length) <= 1 && fuzzyIn(key.s, t.s, 1, true) <= 1 && fuzzyIn(t.s, key.s, 1, true) <= 1 && fuzzyIn(key.j, t.j, 2, true) <= 2)) cands.push({ e, key, fuzzy: 1, score: 79 + adj(e) });
          continue;
        }
        if (key.L < 3 || (key.alias && key.L < 4)) continue;
        const n = key.s.length, maxErr = n >= 14 ? 3 : n >= 9 ? 2 : 1;
        let d = maxErr + 1;
        for (const w of wins) {
          if (n - maxErr > w.s.length) continue;
          const x = fuzzyIn(key.s, w.s.length > n + maxErr ? w.s.slice(0, n + maxErr) : w.s, maxErr, true);
          if (x < d && fuzzyIn(key.j, w.j.slice(0, key.j.length + lim), lim, true) <= lim) d = x;
          if (!d) break;
        }
        if (d <= maxErr) cands.push({ e, key, fuzzy: d, score: 80 + Math.min(key.L, 10) * 3 - d * 7 + adj(e) });
      }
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
J.focusOf = focusOf; J.fuzzyIn = fuzzyIn; J.jamo = jamo; J.sound = sound;
/* 인식기에 미리 알려 줄 바람의나라 낱말 [낱말, 가중치] — 자주 묻는 종류부터 (기기 내장 인식의 낱말 가중치에 씀) */
J.vocab = () => {
  const out = [], add = (t, b) => { t = String(t || '').trim(); if (t.length >= 2 && t.length <= 20) out.push([t, b]); };
  ['퀘스트', '왕퀘', '몬스터', '드랍', '승급', '경험치', '조합', '재료'].forEach(t => add(t, 6));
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
  if (r.kind === 'none') return r.webq ? `도감에는 ${r.webq} 내용이 없어요. 인터넷에서 찾아볼 수 있어요.` : '도감에서 찾지 못했어요. 이름을 조금 더 정확히 말해 주세요.';
  if (r.kind === 'list' && r.names) return `${josa(r.title, '은/는')} ${r.items.slice(0, 4).map(e => e.name).join(', ')}${r.count > 4 ? ' 등 ' + r.count + '개' : ''}입니다. 골라 주세요.`;
  if (r.kind === 'list') return r.title ? `${r.title}입니다. 모두 ${r.count}개예요.` : `비슷한 이름이 ${r.count}개 있어요. 골라 주세요.`;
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
})();
