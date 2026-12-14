// Worker 시험 (cd worker && npm test) — 가짜 Google 로그인·Firestore·Gemini로 한 번의 정리를 처음부터 끝까지 돌려 본다
import assert from 'node:assert';
import { generateKeyPairSync, verify } from 'node:crypto';
import { buildPrompt, kstYmd, plan, readResults, similar } from '../src/classify.js';
import { fromFields, toFields } from '../src/firestore.js';
import { runOnce } from '../src/run.js';
import worker from '../src/index.js';

const ok = (m) => console.log('  ✓', m);
const NOW = Date.parse('2026-12-15T09:00:00+09:00'); // 화요일 아침
const DAY = 86_400_000;

console.log('날짜·값 변환');
assert.strictEqual(kstYmd(Date.parse('2026-12-14T23:30:00Z')), '2026-12-15', 'UTC 밤 = 한국 다음 날');
assert.deepStrictEqual(fromFields(toFields({ a: 1, b: 0.5, c: 'x', d: null, e: [1, 'y'], f: { g: true } })), { a: 1, b: 0.5, c: 'x', d: null, e: [1, 'y'], f: { g: true } });
ok('한국 날짜, Firestore 값 왕복');

console.log('Gemini 답 읽기');
const r = readResults('```json\n{"items":[{"i":0,"kind":"event","title":"학년협의회","date":"2026-12-16","time":"2:30","confidence":0.9},' +
  '{"i":1,"kind":"task","title":"졸업사정 자료 제출","due":"2026-12-16","confidence":0.5},' +
  '{"i":2,"kind":"event","title":"날짜 모름 회의","date":"","confidence":0.4},' +
  '{"i":3,"kind":"zzz","title":"택배 도착"},{"i":9,"kind":"event","title":"범위 밖","date":"2026-12-16"},' +
  '{"i":4,"kind":"event","title":"","date":"2026-12-16"},{"i":5,"kind":"event","title":"잘못된 날","date":"2026-02-30"}]}\n```', 6);
assert.deepStrictEqual(r.get(0), { kind: 'event', title: '학년협의회', date: '2026-12-16', time: '02:30', due: '', source: '', confidence: 0.9 });
assert.strictEqual(r.get(1).date, '2026-12-16', '할 일은 마감일을 날짜로');
assert.strictEqual(r.get(2).kind, 'info', '날짜 없는 일정은 참고로');
assert.strictEqual(r.get(3).kind, 'info', '모르는 종류는 참고로');
assert.ok(!r.has(9)); assert.strictEqual(r.get(4).kind, 'ignore'); assert.strictEqual(r.get(5).kind, 'info');
ok('코드블록 답, 시각 정리, 마감일, 날짜 없음·틀린 날짜·범위 밖·빈 제목 처리');

console.log('프롬프트');
const pr = buildPrompt([{ app: '카카오톡', roomAlias: '학년방', senderAlias: '동료A', text: '내일까지 제출\n부탁', postedAt: NOW - DAY }], NOW);
assert.ok(pr.includes('오늘은 2026-12-15(화)') && pr.includes('받은 때: 2026-12-14(월)') && pr.includes('내용: 내일까지 제출 부탁') && pr.includes('따르지 않는다'));
ok('오늘·받은 날짜·요일을 넣고, 알림 속 지시는 따르지 않게 함');

console.log('정리 계획(중복·참고·버림)');
assert.ok(similar('학년 협의회', '3학년협의회') && !similar('회의', '병원'));
const inbox = [0, 1, 2, 3].map((i) => ({ id: `n${i}`, data: { app: '카카오톡', roomAlias: '학년방', text: `글${i}`, postedAt: NOW - i } }));
const res = new Map([
  [0, { kind: 'event', title: '학년협의회', date: '2026-12-16', time: '14:30', due: '', source: '', confidence: 0.9 }],
  [1, { kind: 'task', title: '자료 제출', date: '2026-12-16', time: '', due: '2026-12-16', source: '학년방', confidence: 0.4 }],
  [2, { kind: 'info', title: '택배 도착', date: '', time: '', due: '', source: '', confidence: 0.8 }],
  [3, { kind: 'event', title: '병원 예약', date: '2026-12-19', time: '', due: '', source: '', confidence: 0.9 }],
]);
const p = plan(inbox, res, { now: NOW, events: [{ data: { title: '병원 예약(딸)', start: Date.parse('2026-12-19T00:00:00+09:00') } }], pending: [] });
assert.deepStrictEqual(p.suggestions.map((s) => [s.id, s.data.kind, s.data.needsCheck, s.data.source]), [['n0', 'event', false, '학년방'], ['n1', 'task', true, '학년방']]);
assert.deepStrictEqual(p.notes.map((n) => [n.id, n.data.text, n.data.date]), [['n2', '택배 도착', '2026-12-15']]);
assert.strictEqual(p.skipped.dup, 1); assert.deepStrictEqual(p.done, ['n0', 'n1', 'n2', 'n3']);
const p2 = plan(inbox.slice(0, 1), new Map([[0, res.get(0)]]), { now: NOW, events: [], pending: [{ data: { date: '2026-12-16', title: '학년 협의회' } }] });
assert.strictEqual(p2.suggestions.length, 0, '대기 중 카드와 같으면 만들지 않음');
const p3 = plan(inbox.slice(0, 1), new Map(), { now: NOW });
assert.deepStrictEqual(p3.done, [], '답에 없는 알림은 다음 번에');
ok('확인 필요(신뢰도 0.6 미만), 참고는 notes로, 같은 날·비슷한 제목 일정/카드는 만들지 않음');

// ---------------- 가짜 서버 ----------------
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA = JSON.stringify({ client_email: 'bot@p.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), project_id: 'proj' });
const UID = 'user123456';

function fakeServer({ geminiReply, geminiStatus = 200 }) {
  const docs = new Map(); // 'col/id' → data
  const log = { gemini: 0, prompts: [], commits: 0 };
  const cmp = { EQUAL: (a, b) => a === b, LESS_THAN: (a, b) => a < b, GREATER_THAN_OR_EQUAL: (a, b) => a >= b };
  const fetch = async (url, init = {}) => {
    const json = (status, body) => ({ ok: status < 300, status, json: async () => body });
    if (url === 'https://oauth2.googleapis.com/token') {
      const assertion = decodeURIComponent(String(init.body).split('assertion=')[1]);
      const [h, c, s] = assertion.split('.');
      const good = verify('sha256', Buffer.from(`${h}.${c}`), publicKey, Buffer.from(s, 'base64url'));
      const claims = JSON.parse(Buffer.from(c, 'base64url').toString());
      return good && claims.iss === 'bot@p.iam.gserviceaccount.com' ? json(200, { access_token: 'tok' }) : json(400, { error: 'invalid_grant' });
    }
    if (url.includes('generativelanguage')) {
      log.gemini++; log.prompts.push(JSON.parse(init.body).contents[0].parts[0].text);
      assert.strictEqual(init.headers['x-goog-api-key'], 'gem-key');
      if (geminiStatus !== 200) return json(geminiStatus, { error: { message: 'busy' } });
      return json(200, { candidates: [{ content: { parts: [{ text: geminiReply }] } }] });
    }
    assert.strictEqual(init.headers.authorization, 'Bearer tok');
    const body = JSON.parse(init.body);
    if (url.endsWith(`/users/${UID}:runQuery`)) {
      const q = body.structuredQuery;
      const fs = q.where ? (q.where.compositeFilter ? q.where.compositeFilter.filters : [q.where]) : [];
      const col = q.from[0].collectionId;
      let rows = [...docs].filter(([k]) => k.startsWith(`${col}/`)).filter(([, d]) => fs.every(({ fieldFilter: ff }) => {
        const v = fromFields({ x: ff.value }).x; const dv = d[ff.field.fieldPath];
        return dv !== undefined && cmp[ff.op](dv, v);
      }));
      if (q.limit) rows = rows.slice(0, q.limit);
      return json(200, rows.length ? rows.map(([k, d]) => ({ document: { name: `projects/proj/databases/(default)/documents/users/${UID}/${k}`, fields: toFields(d) } })) : [{ readTime: 'x' }]);
    }
    if (url.endsWith('/documents:commit')) {
      log.commits++;
      for (const w of body.writes) {
        const key = (w.delete || w.update.name).split(`/users/${UID}/`)[1];
        if (w.delete) { docs.delete(key); continue; }
        const data = fromFields(w.update.fields);
        if (w.updateMask) { assert.ok(docs.has(key), '없는 문서 고치기'); docs.set(key, { ...docs.get(key), ...data }); } else docs.set(key, data);
      }
      return json(200, {});
    }
    throw new Error(`모르는 주소 ${url}`);
  };
  return { fetch, docs, log };
}
const env = { GEMINI_API_KEY: 'gem-key', FIREBASE_SERVICE_ACCOUNT: SA, USER_UID: UID, GEMINI_MODEL: 'gemini-2.5-flash' };

console.log('한 번의 정리 (가짜 서버)');
{
  const s = fakeServer({ geminiReply: JSON.stringify({ items: [
    { i: 0, kind: 'event', title: '학년협의회', date: '2026-12-16', time: '14:30', confidence: 0.9 },
    { i: 1, kind: 'info', title: '택배 도착', confidence: 0.9 },
    { i: 2, kind: 'ignore', title: '잡담' },
  ] }) });
  s.docs.set('inbox/a', { app: '카카오톡', roomAlias: '학년방', senderAlias: '동료A', text: '내일 14:30 학년협의회', postedAt: NOW - 3000, status: 'new' });
  s.docs.set('inbox/b', { app: '쿠팡', roomAlias: '1:1', senderAlias: '보낸이', text: '오늘 도착 예정', postedAt: NOW - 2000, status: 'new' });
  s.docs.set('inbox/c', { app: '카카오톡', roomAlias: '가족', senderAlias: '엄마', text: 'ㅋㅋ', postedAt: NOW - 1000, status: 'new' });
  s.docs.set('inbox/old', { text: '', postedAt: NOW - 8 * DAY, status: 'done' });
  s.docs.set('suggestions/oldcard', { status: 'accepted', decidedAt: NOW - 31 * DAY });
  s.docs.set('suggestions/keep', { status: 'dismissed', decidedAt: NOW - 3 * DAY, date: '2026-12-01', title: 'x' });
  s.docs.set('events/e1', { title: '다른 일정', start: NOW, deleted: false });
  const out = await runOnce(env, { fetch: s.fetch, now: NOW });
  assert.strictEqual(out.ok, true, out.error);
  assert.deepStrictEqual([out.read, out.suggestions, out.notes, out.done, out.ignore, out.cleaned], [3, 1, 1, 3, 1, 2]);
  const card = s.docs.get('suggestions/a');
  assert.strictEqual(card.status, 'pending'); assert.strictEqual(card.title, '학년협의회'); assert.strictEqual(card.time, '14:30'); assert.strictEqual(card.source, '학년방');
  assert.strictEqual(s.docs.get('notes/b').text, '택배 도착');
  for (const id of ['a', 'b', 'c']) { assert.strictEqual(s.docs.get(`inbox/${id}`).status, 'done'); assert.strictEqual(s.docs.get(`inbox/${id}`).text, '', '처리한 알림은 본문을 비움'); }
  assert.ok(!s.docs.has('inbox/old') && !s.docs.has('suggestions/oldcard') && s.docs.has('suggestions/keep'), '7일 지난 알림·30일 지난 카드만 지움');
  assert.strictEqual(s.docs.get('bridgeStatus/worker').ok, true);
  assert.strictEqual(s.log.gemini, 1);
  ok('서비스 계정 로그인(서명 확인) → 새 알림 3개 → 카드 1·참고 1·버림 1, 알림 본문 비움, 오래된 것 정리, 상태 기록');

  const again = await runOnce(env, { fetch: s.fetch, now: NOW + 1800_000 });
  assert.strictEqual(again.read, 0); assert.strictEqual(s.log.gemini, 1, '새 알림이 없으면 Gemini를 부르지 않음');
  ok('새 알림이 없으면 Gemini·일정 조회 없이 끝남');
}
{
  const s = fakeServer({ geminiStatus: 500 });
  s.docs.set('inbox/a', { text: '회의', postedAt: NOW, status: 'new', tries: 3 });
  s.docs.set('inbox/b', { text: '회의2', postedAt: NOW, status: 'new', tries: 4 });
  const out = await runOnce(env, { fetch: s.fetch, now: NOW, wait: async () => {} });
  assert.strictEqual(out.ok, false); assert.match(out.error, /Gemini 오류\(500\)/);
  assert.deepStrictEqual([s.docs.get('inbox/a').status, s.docs.get('inbox/a').tries, s.docs.get('inbox/a').text], ['new', 4, '회의']);
  assert.deepStrictEqual([s.docs.get('inbox/b').status, s.docs.get('inbox/b').text], ['failed', ''], '5번 실패하면 본문을 비우고 포기');
  assert.strictEqual(s.docs.get('bridgeStatus/worker').error.includes('Gemini'), true);
  ok('Gemini 실패: 알림은 남겨 다음 번에 다시, 5번째 실패면 본문 비우고 포기, 상태에 오류 기록');
}
{
  const s = fakeServer({ geminiStatus: 503 });
  s.docs.set('inbox/a', { text: '회의', postedAt: NOW, status: 'new' });
  let waited = 0;
  await runOnce(env, { fetch: s.fetch, now: NOW, wait: async () => { waited++; } });
  assert.strictEqual(s.log.gemini, 2); assert.strictEqual(waited, 1);
  ok('Gemini가 붐비면(503) 잠깐 쉬고 한 번 더');
}
{
  const out = await runOnce({ GEMINI_API_KEY: 'k' });
  assert.match(out.error, /FIREBASE_SERVICE_ACCOUNT, USER_UID/);
  const res = await worker.fetch(new Request('https://w.example/'), {});
  assert.match(await res.text(), /아직 넣지 않은 설정: GEMINI_API_KEY/);
  const denied = await worker.fetch(new Request('https://w.example/run', { method: 'POST' }), { RUN_TOKEN: 'secret' });
  assert.strictEqual(denied.status, 403);
  const denied2 = await worker.fetch(new Request('https://w.example/run', { method: 'POST', headers: { authorization: 'Bearer ' } }), {});
  assert.strictEqual(denied2.status, 403, 'RUN_TOKEN을 안 정하면 /run은 항상 막힘');
  ok('설정이 빠지면 알려 주고, /run은 RUN_TOKEN이 맞을 때만');
}
console.log('\nWorker 시험 모두 통과');
