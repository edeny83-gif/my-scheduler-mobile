// 마이스케쥴 생활 데이터 브리지 Worker (Cloudflare Workers 무료 플랜)
// - 30분마다(Cron): 폰이 올린 알림(inbox)을 Gemini로 정리해 제안 카드(suggestions)·참고(notes)로 만든다
// - 키(Gemini, Firebase 서비스 계정)와 사용자 UID는 Cloudflare 대시보드의 비밀 변수에만 둔다
import { missingConfig, runOnce } from './run.js';

export default {
  async scheduled(event, env, ctx) {
    const r = await runOnce(env);
    // 내용은 남기지 않고 건수만
    console.log(JSON.stringify({ at: new Date().toISOString(), ...r }));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    // 손으로 한 번 돌려 보기: POST /run  (헤더 Authorization: Bearer <RUN_TOKEN>, RUN_TOKEN을 정했을 때만)
    if (url.pathname === '/run' && request.method === 'POST') {
      const auth = request.headers.get('authorization') || '';
      if (!env.RUN_TOKEN || auth !== `Bearer ${env.RUN_TOKEN}`) return new Response('허용되지 않음', { status: 403 });
      const r = await runOnce(env);
      return Response.json(r, { status: r.ok ? 200 : 500 });
    }
    const miss = missingConfig(env);
    return new Response(miss.length ? `마이스케쥴 Worker 작동 중 — 아직 넣지 않은 설정: ${miss.join(', ')}` : '마이스케쥴 Worker 작동 중 — 설정 완료', {
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  },
};
