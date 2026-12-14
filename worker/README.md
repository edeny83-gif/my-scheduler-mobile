# 마이스케쥴 생활 데이터 브리지 Worker (2단계)

폰 앱이 올린 알림(`users/{uid}/inbox`, 이미 폰에서 이름·번호를 가린 글)을 **30분마다** Gemini로 읽어
- 일정·할 일 후보 → `suggestions` (앱의 설정 → 알림 수집 → 수집함에서 "일정에 넣기 / 고치기 / 무시")
- 참고(택배 도착·결제 등) → `notes`
- 쓸모없는 것 → 버림

으로 나눈다. 처리한 알림은 본문을 비우고, 7일 지나면 지운다. 처리한 카드·참고는 30일 뒤 지운다.
마지막 실행 결과(건수만)는 `bridgeStatus/worker`에 남겨 앱 수집함 맨 위에 보인다.

모두 무료 요금제 안에서 돈다: Cloudflare Workers 무료(하루 10만 요청, Cron 30분 = 하루 48번), Firebase Spark(하루 읽기 5만 — 새 알림이 없으면 한 번에 4건쯤만 읽음), Gemini API 무료 등급.

## 처음 한 번 설정 (순서대로)

> 키 값은 어디에도 붙여 넣지 마세요(대화·코드·GitHub 이슈). 아래에 적힌 곳에만 넣습니다.

### 1. Cloudflare 계정과 배포 권한 (GitHub에 넣음)
1. https://dash.cloudflare.com 에서 무료 계정을 만든다.
2. 오른쪽 위 사람 아이콘 → **My Profile → API Tokens → Create Token → "Edit Cloudflare Workers" 템플릿 → Continue → Create Token**. 나온 토큰을 복사한다(한 번만 보임).
3. 대시보드 왼쪽 **Workers & Pages** 화면 오른쪽의 **Account ID**를 복사한다.
4. GitHub 저장소 `my-scheduler-mobile` → **Settings → Secrets and variables → Actions → New repository secret**:
   - `CLOUDFLARE_API_TOKEN` = 2번 토큰
   - `CLOUDFLARE_ACCOUNT_ID` = 3번 ID
5. **Actions → Worker Deploy → Run workflow**(또는 이 폴더가 바뀐 PR을 병합)하면 `myscheduler-bridge` Worker가 만들어진다.
   Worker 주소(…workers.dev)를 열면 "아직 넣지 않은 설정: …"이 보이면 정상.

### 2. Worker 비밀 변수 (Cloudflare 대시보드에 넣음)
**Workers & Pages → myscheduler-bridge → Settings → Variables and Secrets → Add** 에서 종류를 **Secret**으로 골라 넣는다.

| 이름 | 값 | 어디서 |
|---|---|---|
| `GEMINI_API_KEY` | Gemini API 키 | https://aistudio.google.com/apikey → Create API key |
| `FIREBASE_SERVICE_ACCOUNT` | 서비스 계정 JSON **파일 내용 전체** | Firebase 콘솔 → ⚙ 프로젝트 설정 → 서비스 계정 → **새 비공개 키 생성** |
| `USER_UID` | 내 계정 UID(28자쯤) | Firebase 콘솔 → Authentication → Users → 내 이메일 줄의 "사용자 UID" |
| `RUN_TOKEN` (선택) | 아무도 못 맞힐 긴 글자 | 손으로 한 번 돌려 볼 때만(아래) |

- 서비스 계정 키는 Firebase 데이터 전체를 읽고 쓸 수 있는 열쇠다. Cloudflare 비밀 변수에만 넣고, 받은 JSON 파일은 넣은 뒤 지운다.
- 넣고 나서 Worker 주소를 다시 열면 "설정 완료"가 보인다.

### 3. 폰에서 업로드 켜기
앱 → 설정 → 알림 수집 → 설정 탭 → **업로드** 켜기(로그인 필요). 그 뒤 들어온 알림 중 걸러진 것만 올라가고,
30분 안에 수집함 맨 위 "정리 서버: 마지막 정리 …"가 바뀌며 카드가 나타난다.

## 확인·문제 해결
- 수집함 맨 위 줄이 "정리 서버 오류: …"면 그 문구를 알려 주세요(Google 로그인 실패 = 서비스 계정 JSON 확인, Firestore 오류(403) = 프로젝트가 다름, Gemini 오류(400/403) = 키 확인).
- 손으로 돌려 보기(선택, PC): `curl -X POST -H "Authorization: Bearer <RUN_TOKEN>" https://myscheduler-bridge.<내이름>.workers.dev/run` → 건수 JSON.
- 같은 날짜·비슷한 제목의 일정이나 대기 중 카드가 이미 있으면 새 카드를 만들지 않는다. 신뢰도 0.6 미만이거나 날짜를 모르면 "확인 필요".
- Gemini가 실패하면 알림을 그대로 두고 다음 번에 다시 한다. 5번 연속 실패한 알림은 본문을 비우고 `failed`로 둔다.

## 개인정보
- Worker가 보는 것은 폰에서 이미 가린 글뿐이고, 로그에는 건수만 남긴다.
- **Gemini API 무료 등급은 Google이 보낸 내용을 서비스 개선에 쓸 수 있다**(사람이 볼 수도 있음). 학교 업무 메시지를 보내도 되는지 학교·교육청 지침을 먼저 확인하고, 걱정되면 Google AI Studio에서 결제를 연결한 유료 등급(데이터를 개선에 쓰지 않음)을 쓰거나 학교 업무 방은 수집 대상에서 뺀다.

## 개발
- `npm test` — 가짜 Google 로그인·Firestore·Gemini로 처음부터 끝까지 시험
- `npm run check` — 배포 묶음 만들기만(`wrangler deploy --dry-run`)
- 코드: `src/index.js`(Cron·주소), `src/run.js`(한 번의 정리), `src/classify.js`(프롬프트·답 읽기·중복, 한국 시간), `src/firestore.js`(서비스 계정 로그인·REST)
- AI 답 읽기는 앱과 같은 `../src/core/jsonReply.js`를 쓴다.
