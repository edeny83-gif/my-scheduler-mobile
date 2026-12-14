// 알림 수집(생활 데이터 브리지 1단계)의 순수 로직 — React·네이티브 없이 시험한다(test/collect.test.js).
// 폰 알림 기록(record) → 걸러 내기(앱·대화방·키워드) → 익명화(별칭·마스킹) → 중복 제거 → Firestore inbox 문서.
// 기록 모양(네이티브 CollectorService가 만듦):
//   { seq, at(ms), pkg, app(앱 이름), title, sender, room(단체방 이름, 1:1이면 ""), isGroup, text(앞 textLimit자), len(원래 길이) }

const KAKAO = 'com.kakao.talk';

/** 설계서의 기본 키워드 */
const COMMON_KEYWORDS = ['제출', '마감', '까지', '회의', '협의', '일정', '변경', '도착', '결제', '생일', '병원', '예약', '준비물', '알림장'];
/** 앱 이름으로 고르는 키워드 묶음(새 앱을 목록에 넣을 때 처음 값) */
const PRESETS = [
  { test: /카카오|kakao\.talk/i, keywords: ['생일', '병원', '예약', '모임', '준비물', '픽업', '몇 시', '제출', '까지', '회의', '협의', '변경', '일정'] },
  { test: /하이클래스|hiclass/i, keywords: ['알림장', '준비물', '행사', '설문', '체험학습', '결석', '조퇴', '상담'] },
  { test: /이음|ucware|eum/i, keywords: ['제출', '마감', '회의', '안내'] },
  { test: /쿠팡|coupang|택배|배송|cj|로젠|우체국|한진|롯데/i, keywords: ['도착', '배송'] },
  { test: /카드|card|페이|pay/i, keywords: ['승인', '결제'] },
];
const keywordsFor = (pkg, label) => {
  const p = PRESETS.find((x) => x.test.test(`${label || ''} ${pkg || ''}`));
  return [...(p ? p.keywords : COMMON_KEYWORDS)];
};

const DEFAULT_CONFIG = {
  enabled: false,      // 알림 수집 켜기(끄면 '수집 일시정지')
  upload: false,       // 업로드: 걸러 낸 항목만 익명화해서 users/{uid}/inbox에 올림. 끄면 '기록만' 모드
  uploadFromSeq: 0,    // 여기까지의 기록은 이미 올렸거나 올리지 않기로 함(업로드를 켠 순간 이전 '기록만' 기록 포함)
  apps: [
    { pkg: KAKAO, label: '카카오톡', on: true, chooseRooms: true, keywords: keywordsFor(KAKAO, '카카오톡') },
    { pkg: 'com.coupang.mobile', label: '쿠팡', on: true, chooseRooms: false, keywords: ['도착', '배송'] },
  ],
  rooms: {},           // 대화방 선택 { roomKey: true } — chooseRooms 앱(카카오톡)은 고른 방만 통과
  knownRooms: [],      // 이미 본 대화방(처음 보는 1:1 상대를 알려 주려고)
  aliases: [],         // 별칭 표 [{ from: '실명·방 이름', to: '별칭' }]
  mask: { phone: true, account: true, address: true, names: true },
};

function normalizeConfig(c) {
  const x = { ...DEFAULT_CONFIG, ...(c || {}) };
  x.apps = (Array.isArray(x.apps) ? x.apps : DEFAULT_CONFIG.apps)
    .filter((a) => a && typeof a.pkg === 'string' && a.pkg)
    .map((a) => ({ pkg: a.pkg, label: String(a.label || a.pkg), on: a.on !== false, chooseRooms: !!a.chooseRooms, keywords: (Array.isArray(a.keywords) ? a.keywords : []).map((k) => String(k).trim()).filter(Boolean) }));
  x.rooms = x.rooms && typeof x.rooms === 'object' ? x.rooms : {};
  x.knownRooms = Array.isArray(x.knownRooms) ? x.knownRooms : [];
  x.aliases = (Array.isArray(x.aliases) ? x.aliases : []).filter((a) => a && String(a.from || '').trim()).map((a) => ({ from: String(a.from).trim(), to: String(a.to || '').trim() }));
  x.mask = { ...DEFAULT_CONFIG.mask, ...(x.mask || {}) };
  x.uploadFromSeq = Number(x.uploadFromSeq) || 0;
  return x;
}

/** 네이티브(CollectorService)에 넘길 값: 켜짐, 허용 목록, 본문을 몇 글자까지 남길지 */
const nativeConfig = (cfg) => ({
  enabled: !!cfg.enabled,
  packages: cfg.apps.filter((a) => a.on).map((a) => a.pkg),
  textLimit: cfg.upload ? 500 : 50, // 기록만 모드는 앞 50자, 업로드 모드는 일정 판단에 필요한 만큼
});

/** 대화방 열쇠: 단체방은 방 이름, 1:1은 보낸 사람 표시 이름 */
const roomKey = (r) => (r.isGroup && r.room ? `g:${r.room}` : `p:${r.sender || r.title || ''}`);
const roomName = (key) => String(key).slice(2);

const appOf = (cfg, pkg) => cfg.apps.find((a) => a.pkg === pkg) || null;

/** 수집한 기록에서 대화방 목록(대화방을 고르는 앱만): [{ key, name, isGroup, count, last }] 최근 순 */
function roomsFrom(records, cfg) {
  const m = new Map();
  for (const r of records) {
    const a = appOf(cfg, r.pkg);
    if (!a || !a.chooseRooms) continue;
    const key = roomKey(r);
    if (key.length <= 2) continue;
    const x = m.get(key) || { key, name: roomName(key), isGroup: key.startsWith('g:'), count: 0, last: 0 };
    x.count += 1; x.last = Math.max(x.last, r.at || 0);
    m.set(key, x);
  }
  return [...m.values()].sort((a, b) => b.last - a.last);
}

/** 처음 보는 대화 상대(1:1·단체방) — 카톡 이름이 바뀌면 선택이 풀리므로 다시 고르게 알린다 */
function newRooms(records, cfg) {
  const known = new Set(cfg.knownRooms);
  return roomsFrom(records, cfg).filter((x) => !known.has(x.key) && !cfg.rooms[x.key]);
}

/** 기록 하나가 걸러지는지: { ok, reason } */
function passes(r, cfg) {
  const a = appOf(cfg, r.pkg);
  if (!a) return { ok: false, reason: '허용 목록에 없는 앱' };
  if (!a.on) return { ok: false, reason: '꺼 둔 앱' };
  if (a.chooseRooms && !cfg.rooms[roomKey(r)]) return { ok: false, reason: '고르지 않은 대화방' };
  if (a.keywords.length) {
    const hay = `${r.title || ''} ${r.room || ''} ${r.text || ''}`.toLowerCase();
    const hit = a.keywords.find((k) => hay.includes(k.toLowerCase()));
    if (!hit) return { ok: false, reason: '키워드 없음' };
    return { ok: true, reason: `키워드 "${hit}"` };
  }
  return { ok: true, reason: '키워드 없이 모두 통과' };
}

/** 같은 앱·같은 대화방에서 같은 본문이 5분 안에 다시 오면 뒤의 것은 버린다(카톡은 같은 알림을 여러 번 갱신) */
function dedupe(records, windowMs = 5 * 60 * 1000) {
  const last = new Map();
  const out = [];
  for (const r of [...records].sort((a, b) => (a.at || 0) - (b.at || 0) || (a.seq || 0) - (b.seq || 0))) {
    const k = `${r.pkg}|${roomKey(r)}|${String(r.text || '').trim()}`;
    const prev = last.get(k);
    last.set(k, r.at || 0);
    if (prev != null && (r.at || 0) - prev <= windowMs) continue;
    out.push(r);
  }
  return out;
}

// ---------------- 익명화 ----------------
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const NAME_STOP = new Set(['학부모', '선생', '교장', '교감', '부장', '담임', '고객', '회원', '여러분', '기사', '택배기사', '주무관', '실무사', '학년', '반장', '보호자', '교수', '원장', '사장', '과장', '팀장', '대리', '부모', '어머', '아버']);

/** 전화·카드·계좌·주소·호칭 붙은 이름 가리기 */
function mask(text, opt = DEFAULT_CONFIG.mask) {
  let s = String(text || '');
  if (opt.account) {
    s = s.replace(/\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/g, '[카드번호]');
    s = s.replace(/\((?:[\d*]){3,4}\)/g, '(****)');                       // 카드 끝자리 "(1*2*)"
    s = s.replace(/잔액\s*:?\s*-?[\d,]+\s*원?/g, '잔액 [생략]');
  }
  if (opt.phone) s = s.replace(/(?:\+?82[-.\s]?)?\b0\d{1,2}[-.\s)]?\d{3,4}[-.\s]?\d{4}\b/g, '[전화번호]');
  if (opt.account) {
    s = s.replace(/\b\d{2,6}(?:-\d{2,8}){1,4}\b/g, (m) => (m.replace(/-/g, '').length >= 10 ? '[계좌번호]' : m));
    s = s.replace(/\b\d{10,16}\b/g, '[번호]');
  }
  if (opt.address) {
    s = s.replace(/\d{1,4}\s?동\s?\d{1,4}\s?호/g, '[동·호수]');
    s = s.replace(/[가-힣\d]+(?:로|길)\s?\d{1,4}(?:-\d{1,4})?(?:번길\s?\d{1,4}(?:-\d{1,4})?)?(?![\d시분초일월년명개차교층원%번주])/g, '[주소]');
  }
  if (opt.names) {
    s = s.replace(/(^|[^가-힣])([가-힣]{2,4})(\s?)(선생님|어머님|아버님|님)/g, (m, pre, name, sp, hon) => {
      if (sp === '' && hon === '님' && name.endsWith('선생')) { name = name.slice(0, -2); hon = '선생님'; } // "교장선생님"·"김철수선생님"
      return name.length < 2 || NAME_STOP.has(name) ? m : `${pre}○○${sp}${hon}`;
    });
  }
  return s;
}

/** 별칭 표 적용(긴 이름부터) */
function applyAliases(text, aliases) {
  let s = String(text || '');
  for (const a of [...aliases].sort((x, y) => y.from.length - x.from.length)) {
    s = s.replace(new RegExp(esc(a.from), 'g'), a.to || '○○');
  }
  return s;
}
const aliasOf = (name, aliases) => {
  const n = String(name || '').trim();
  const a = aliases.find((x) => x.from === n);
  return a ? (a.to || '○○') : '';
};

/** 가린 뒤에도 남은 위험한 모양(긴 숫자·이메일) — 있으면 올리지 않는다 */
const looksUnsafe = (s) => /\d{9,}/.test(String(s).replace(/[-\s]/g, '')) || /[\w.+-]+@[\w-]+\.[\w.]+/.test(s);

const hash = (str) => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0; return h.toString(36); };

/**
 * 기록 → Firestore inbox 문서 { id, doc } (올리면 안 되는 것이면 null)
 * 실명은 별칭이 없으면 "보낸이"·"단체방"·"1:1"로만 남긴다.
 */
function toInbox(r, cfg, now = Date.now()) {
  const a = appOf(cfg, r.pkg);
  const roomAlias = r.isGroup && r.room ? (aliasOf(r.room, cfg.aliases) || '단체방') : '1:1';
  const senderAlias = aliasOf(r.sender || r.title, cfg.aliases) || '보낸이';
  const text = mask(applyAliases(r.text, cfg.aliases), cfg.mask).trim();
  if (!text || looksUnsafe(text)) return null;
  const id = `${String(r.pkg).replace(/[^\w]/g, '_')}-${r.at}-${hash(`${r.pkg}|${roomKey(r)}|${r.text}`)}`;
  return {
    id,
    doc: {
      app: a ? a.label : String(r.app || r.pkg),
      pkg: String(r.pkg),
      roomAlias, senderAlias, text,
      truncated: (r.len || 0) > String(r.text || '').length,
      postedAt: Number(r.at) || now,
      status: 'new',
      createdAt: now,
    },
  };
}

/** 올릴 것 고르기: uploadFromSeq(올린 곳까지) 이후 + 걸러짐 통과 + 중복 제거 → [{ seq, id, doc }] */
function planUpload(records, cfg, now = Date.now()) {
  const passed = records.filter((r) => passes(r, cfg).ok);
  const out = [];
  // 중복 제거는 지난번 것까지 함께 보고 판단(경계에 걸친 카톡 갱신 알림도 거름), 올리는 것은 새 기록만
  for (const r of dedupe(passed).filter((x) => (x.seq || 0) > cfg.uploadFromSeq)) {
    const x = toInbox(r, cfg, now);
    if (x) out.push({ seq: r.seq, ...x });
  }
  return out;
}

module.exports = {
  KAKAO, COMMON_KEYWORDS, DEFAULT_CONFIG, keywordsFor, normalizeConfig, nativeConfig,
  roomKey, roomName, roomsFrom, newRooms, passes, dedupe, mask, applyAliases, looksUnsafe, toInbox, planUpload,
};
