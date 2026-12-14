// 알림 수집 규칙 시험 (node test/collect.test.js) — 가짜 알림으로 거르기·가리기·중복 제거 확인
process.env.TZ = 'Asia/Seoul';
const assert = require('node:assert');
const c = require('../src/core/collect');
const ok = (m) => console.log('  ✓', m);

const T = new Date(2026, 11, 15, 9, 0).getTime();
const kakao = (o) => ({ pkg: c.KAKAO, app: '카카오톡', title: '', sender: '', room: '', isGroup: false, text: '', len: 0, at: T, ...o });

console.log('설정');
const cfg0 = c.normalizeConfig({});
assert.strictEqual(cfg0.enabled, false); assert.strictEqual(cfg0.upload, false);
assert.deepStrictEqual(c.nativeConfig(cfg0), { enabled: false, packages: [c.KAKAO, 'com.coupang.mobile'], textLimit: 50 });
assert.strictEqual(c.nativeConfig({ ...cfg0, upload: true, enabled: true }).textLimit, 500);
const cfgOld = c.normalizeConfig({ apps: [{ pkg: 'x', label: 'X', keywords: [' 회의 ', ''] }, null], aliases: [{ from: ' ', to: 'a' }] });
assert.deepStrictEqual(cfgOld.apps[0].keywords, ['회의']); assert.strictEqual(cfgOld.aliases.length, 0); assert.ok(cfgOld.mask.phone);
assert.ok(c.keywordsFor('com.x.hiclass', '하이클래스').includes('알림장'));
assert.deepStrictEqual(c.keywordsFor('a.b', '모르는 앱'), c.COMMON_KEYWORDS);
ok('기본값은 수집·업로드 모두 꺼짐, 기록만 50자/업로드 500자, 깨진 설정 정리, 앱별 키워드 묶음');

console.log('대화방 구분 (단체방·1:1)');
const g = kakao({ room: '6학년 학년방', isGroup: true, sender: '김민수', title: '6학년 학년방', text: '내일까지 성적 제출 부탁드려요' });
const p = kakao({ sender: '엄마', title: '엄마', text: '토요일 병원 예약했어' });
assert.strictEqual(c.roomKey(g), 'g:6학년 학년방'); assert.strictEqual(c.roomKey(p), 'p:엄마');
const rooms = c.roomsFrom([g, p, { ...g, at: T + 1 }], cfg0);
assert.deepStrictEqual(rooms.map((r) => [r.name, r.isGroup, r.count]), [['6학년 학년방', true, 2], ['엄마', false, 1]]);
assert.strictEqual(c.newRooms([g, p], { ...cfg0, knownRooms: ['p:엄마'] }).length, 1);
assert.strictEqual(c.newRooms([g, p], { ...cfg0, knownRooms: ['p:엄마'], rooms: { 'g:6학년 학년방': true } }).length, 0);
ok('단체방은 방 이름, 1:1은 보낸 사람 이름으로 구분, 처음 보는 대화 상대 찾기');

console.log('걸러 내기');
assert.deepStrictEqual(c.passes(g, cfg0), { ok: false, reason: '고르지 않은 대화방' });
const cfg1 = { ...cfg0, rooms: { 'g:6학년 학년방': true, 'p:엄마': true } };
assert.strictEqual(c.passes(g, cfg1).ok, true);
assert.strictEqual(c.passes(p, cfg1).ok, true);
assert.deepStrictEqual(c.passes({ ...p, text: 'ㅋㅋㅋ 알았어' }, cfg1), { ok: false, reason: '키워드 없음' });
assert.strictEqual(c.passes({ ...g, pkg: 'com.other' }, cfg1).reason, '허용 목록에 없는 앱');
const cfgOff = { ...cfg1, apps: cfg1.apps.map((a) => ({ ...a, on: false })) };
assert.strictEqual(c.passes(g, cfgOff).reason, '꺼 둔 앱');
const coupang = { pkg: 'com.coupang.mobile', title: '쿠팡', text: '오늘 도착 예정입니다', at: T };
assert.ok(c.passes(coupang, cfg1).ok);
const cfgAll = { ...cfg1, apps: [...cfg1.apps, { pkg: 'z', label: 'Z', on: true, chooseRooms: false, keywords: [] }] };
assert.ok(c.passes({ pkg: 'z', text: '아무 글' }, cfgAll).ok);
ok('허용 목록·꺼 둔 앱·고르지 않은 방·키워드 없음은 통과 못 함, 키워드를 비우면 모두 통과');

console.log('익명화');
assert.strictEqual(c.mask('연락처 010-1234-5678로 주세요'), '연락처 [전화번호]로 주세요');
assert.strictEqual(c.mask('01012345678'), '[전화번호]');
assert.strictEqual(c.mask('학교 033-123-4567'), '학교 [전화번호]');
assert.strictEqual(c.mask('국민 123-45-678901 입금'), '국민 [계좌번호] 입금');
assert.strictEqual(c.mask('신한카드(1*2*) 승인 12,000원 잔액 345,000원'), '신한카드(****) 승인 12,000원 잔액 [생략]');
assert.strictEqual(c.mask('카드 1234-5678-9012-3456'), '카드 [카드번호]');
assert.strictEqual(c.mask('춘천시 중앙로 23-1 앞'), '춘천시 [주소] 앞');
assert.strictEqual(c.mask('101동 1203호로 배송'), '[동·호수]로 배송');
assert.strictEqual(c.mask('김철수 선생님께 전달'), '○○ 선생님께 전달'); assert.strictEqual(c.mask('김철수선생님'), '○○선생님');
assert.strictEqual(c.mask('학부모님 안내, 교장선생님 말씀'), '학부모님 안내, 교장선생님 말씀');
// 날짜·시각·금액은 그대로 (일정 판단에 필요)
for (const keep of ['2026-12-16 14:30 협의회', '12/16(수) 오후 2시 반', '학교로 3시까지 오세요', '3층 회의실 15:00', '승인 12,000원', '2026.12.16']) assert.strictEqual(c.mask(keep), keep, keep);
assert.strictEqual(c.applyAliases('김민수 선생님, 김민 선생님', [{ from: '김민', to: '동료B' }, { from: '김민수', to: '동료A' }]), '동료A 선생님, 동료B 선생님');
assert.ok(c.looksUnsafe('번호 123456789012')); assert.ok(c.looksUnsafe('메일 a.b@school.kr')); assert.ok(!c.looksUnsafe('14:30 협의회 [전화번호]'));
ok('전화·카드·계좌·잔액·주소·호칭 붙은 이름은 가리고 날짜·시각·금액은 남김, 별칭은 긴 이름부터');

console.log('업로드할 문서');
const cfg2 = { ...cfg1, aliases: [{ from: '6학년 학년방', to: '학년방' }, { from: '김민수', to: '동료A' }] };
const d1 = c.toInbox({ ...g, text: '김민수입니다. 내일까지 성적 제출, 문의 010-1111-2222', len: 120 }, cfg2, 5);
assert.deepStrictEqual(d1.doc, { app: '카카오톡', pkg: c.KAKAO, roomAlias: '학년방', senderAlias: '동료A', text: '동료A입니다. 내일까지 성적 제출, 문의 [전화번호]', truncated: true, postedAt: T, status: 'new', createdAt: 5 });
assert.ok(/^com_kakao_talk-\d+-\w+$/.test(d1.id));
assert.strictEqual(c.toInbox({ ...g, text: '안녕' }, cfg2).id, c.toInbox({ ...g, text: '안녕' }, cfg2).id); // 다시 올려도 같은 문서
const d2 = c.toInbox(p, cfg1, 5).doc;
assert.strictEqual(d2.roomAlias, '1:1'); assert.strictEqual(d2.senderAlias, '보낸이'); // 별칭이 없으면 실명을 남기지 않음
assert.strictEqual(c.toInbox({ ...p, text: '계좌 3333 0123 4567 89 보내줘' }, { ...cfg1, mask: { ...cfg1.mask, account: false } }), null);
ok('별칭·가리기 적용, 별칭 없는 이름은 보낸이/단체방/1:1, 위험한 모양이 남으면 올리지 않음, 같은 알림은 같은 문서 id');

console.log('중복 제거·업로드 범위');
const recs = [
  { ...g, seq: 1, at: T },
  { ...g, seq: 2, at: T + 60_000 },                // 1분 뒤 같은 글(카톡 갱신) → 버림
  { ...g, seq: 3, at: T + 7 * 60_000 },            // 7분 뒤 같은 글 → 새 알림
  { ...p, seq: 4, at: T + 1 },
  { ...p, seq: 5, text: '응', at: T + 2 },          // 키워드 없음
];
assert.deepStrictEqual(c.dedupe(recs).map((r) => r.seq), [1, 4, 5, 3]);
assert.deepStrictEqual(c.planUpload(recs, { ...cfg1, uploadFromSeq: 0 }).map((x) => x.seq), [1, 4, 3]);
assert.deepStrictEqual(c.planUpload(recs, { ...cfg1, uploadFromSeq: 1 }).map((x) => x.seq), [4, 3]); // seq 2는 지난번 1과 중복
assert.deepStrictEqual(c.planUpload(recs, { ...cfg1, uploadFromSeq: 5 }), []);
ok('같은 방·같은 글 5분 안은 한 번만, 지난번 올린 곳 이후만 올림');

console.log('\n알림 수집 시험 모두 통과');
