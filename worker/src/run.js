// 30분마다 하는 일: inbox(status=new) → Gemini 분류 → suggestions / notes 저장 → inbox 비우기 → 오래된 것 지우기
// 로그에는 건수만 남기고 알림 내용은 남기지 않는다.
import { Firestore, getAccessToken, readServiceAccount } from './firestore.js';
import { buildPrompt, kstYmd, plan, readResults } from './classify.js';

const DAY = 86_400_000;
export const LIMIT = 50;
export const MAX_TRIES = 5;
const KEEP = { inboxDays: 7, suggestionDays: 30, noteDays: 30 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Gemini 한 번 부르기(붐비면 잠깐 쉬었다 한 번 더) → 답 글 */
export async function askGemini(prompt, { key, model, fetch: f = fetch, wait = sleep }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = JSON.stringify({
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await f(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body });
    const j = await res.json().catch(() => ({}));
    if (res.ok) {
      const text = (((j.candidates || [])[0] || {}).content || {}).parts?.map((p) => p.text || '').join('') || '';
      if (!text) throw new Error('Gemini 답이 비어 있습니다');
      return text;
    }
    if ((res.status === 503 || res.status === 429) && attempt === 0) { await wait(5000); continue; }
    throw new Error(`Gemini 오류(${res.status}): ${(j.error && j.error.message) || ''}`.trim());
  }
  throw new Error('Gemini가 계속 바쁩니다');
}

/** 설정 확인 → 빠진 것 목록 */
export function missingConfig(env) {
  return ['GEMINI_API_KEY', 'FIREBASE_SERVICE_ACCOUNT', 'USER_UID'].filter((k) => !env[k]);
}

/**
 * 한 번 정리. deps: { fetch, now, wait } (시험에서 바꿔 끼움)
 * → { ok, read, suggestions, notes, done, dup, ignore, failed, cleaned, error? }
 */
export async function runOnce(env, deps = {}) {
  const f = deps.fetch || fetch;
  const now = deps.now ?? Date.now();
  const miss = missingConfig(env);
  if (miss.length) return { ok: false, error: `설정이 아직 없습니다: ${miss.join(', ')}` };

  const sa = readServiceAccount(env.FIREBASE_SERVICE_ACCOUNT);
  const token = await getAccessToken(sa, { fetch: f, now });
  const db = new Firestore({ projectId: sa.projectId, uid: env.USER_UID, token, fetch: f });
  const summary = { ok: true, read: 0, suggestions: 0, notes: 0, done: 0, dup: 0, ignore: 0, failed: 0, cleaned: 0 };

  try {
    // 1) 새 알림(최대 50개)
    const inbox = (await db.query('inbox', [['status', 'EQUAL', 'new']], { limit: LIMIT }))
      .sort((a, b) => (a.data.postedAt || 0) - (b.data.postedAt || 0));
    summary.read = inbox.length;

    if (inbox.length) {
      // 2) Gemini로 분류 — 실패하면 알림은 그대로 두고(tries+1) 다음 번에 다시
      let results;
      try {
        const text = await askGemini(buildPrompt(inbox.map((x) => x.data), now), { key: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || 'gemini-2.5-flash', fetch: f, wait: deps.wait });
        results = readResults(text, inbox.length);
      } catch (e) {
        const ops = inbox.map((x) => {
          const tries = (Number(x.data.tries) || 0) + 1;
          return tries >= MAX_TRIES
            ? { patch: ['inbox', x.id, { status: 'failed', text: '', tries, processedAt: now }] } // 계속 실패한 알림은 본문을 비우고 포기
            : { patch: ['inbox', x.id, { tries }] };
        });
        await db.commit(ops);
        summary.failed = inbox.length;
        throw e;
      }

      // 3) 중복 확인용: 어제 이후 일정 + 대기 중 카드
      const since = Date.parse(`${kstYmd(now - DAY)}T00:00:00+09:00`);
      const [events, pending] = await Promise.all([
        db.query('events', [['start', 'GREATER_THAN_OR_EQUAL', since]]),
        db.query('suggestions', [['status', 'EQUAL', 'pending']]),
      ]);
      const p = plan(inbox, results, { events, pending, now });

      // 4) 저장 + 처리한 알림은 본문 비우기
      await db.commit([
        ...p.suggestions.map((s) => ({ set: ['suggestions', s.id, s.data] })),
        ...p.notes.map((n) => ({ set: ['notes', n.id, n.data] })),
        ...p.done.map((id) => ({ patch: ['inbox', id, { status: 'done', text: '', processedAt: now }] })),
      ]);
      Object.assign(summary, { suggestions: p.suggestions.length, notes: p.notes.length, done: p.done.length, dup: p.skipped.dup, ignore: p.skipped.ignore });
    }

    // 5) 오래된 것 지우기: 알림 7일, 처리한 카드 30일, 참고 30일
    const old = await Promise.all([
      db.query('inbox', [['postedAt', 'LESS_THAN', now - KEEP.inboxDays * DAY]], { limit: 400 }).then((r) => r.map((x) => ['inbox', x.id])),
      db.query('suggestions', [['decidedAt', 'LESS_THAN', now - KEEP.suggestionDays * DAY]], { limit: 400 }).then((r) => r.map((x) => ['suggestions', x.id])),
      db.query('notes', [['createdAt', 'LESS_THAN', now - KEEP.noteDays * DAY]], { limit: 400 }).then((r) => r.map((x) => ['notes', x.id])),
    ]);
    const dels = old.flat();
    if (dels.length) await db.commit(dels.map((d) => ({ del: d })));
    summary.cleaned = dels.length;
  } catch (e) {
    summary.ok = false;
    summary.error = (e && e.message) || String(e);
  }

  // 6) 앱이 보는 상태(건수만)
  try {
    await db.commit([{ set: ['bridgeStatus', 'worker', { lastRun: now, ok: summary.ok, error: summary.error || '', read: summary.read, suggestions: summary.suggestions, notes: summary.notes, failed: summary.failed }] }]);
  } catch { /* 상태 기록 실패는 무시 */ }
  summary.reads = db.reads; summary.writes = db.writes;
  return summary;
}
