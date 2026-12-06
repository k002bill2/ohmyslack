# SECURITY_REVIEW_P1 — W-15 P1 MVP 보안 리뷰

> 기준 커밋: `main 3e83e47`(worktree `p1-w15-security`). 작성일 2026-11-07. 읽기 전용 리뷰라 코드는 바꾸지 않았습니다.
> 대조한 정본: TRD R3.2 §3·§4·§5·§5-1(S1–S13)·§6, `docs/08-security/THREAT_MODEL.md`, DEV_DESIGN §2-4·§6-3.
> 방법: 소스 정적 분석이 기본입니다. 메모리 `app.inject`와 함수 단위 재현, 테스트 DB(`.env.test`) 통합 테스트를 함께 썼습니다. 운영 DB·운영 `.env`·외부 네트워크에는 접근하지 않았습니다.
> 심각도 기준(security-audit):
> - High: 명시된 통제를 완전히 우회하고 실제 피해(계정 탈취, 참여자 밖 본문 노출, 다른 사용자에게 저장형 스크립트 실행)가 생기는 경우
> - Medium: 경계 위반이지만 영향 범위가 제한적인 경우
> - Low: 영향이 작거나 전제 조건이 드문 경우

## 최종 판정

**`W-15 PASS`** — Critical 0, High 0, Medium 1, Low 5.

## 1. 결함 목록 (심각도순)

### F-1 · Medium · 메시지 본문 파서의 O(n²) 처리로 생기는 저장형 클라이언트 DoS

**위치**
- `apps/web/src/features/conversation/render.ts:21-23`: `count()`가 호출될 때마다 문자열 전체를 `split`합니다.
- `render.ts:26-36`: `trimTrailing`이 한 글자를 뗄 때마다 `count`를 다시 부릅니다.
- `render.ts:17`: `LINK_CANDIDATE`가 콜론 없는 긴 단어에서 시작 위치마다 끝까지 다시 스캔합니다.
- `MessageBody.tsx`, `MessageItem.tsx`에 `useMemo`·`React.memo`가 없어, store가 이벤트를 낼 때마다 보이는 모든 메시지가 다시 파싱됩니다.

**재현(메인에서 직접 측정)**
- 측정 스크립트: `dev/active/p1-w15-security/perf.ts`(`npx tsx`로 실행, 5회 평균)
- `'http://a.co/' + ')'.repeat(3988)`(4000자): **93.9 ms/parse**
- `'a'.repeat(4000)`: 27.0 ms/parse
- 일반 링크 본문(3990자): 0.2 ms/parse
- 4000자는 서버 상한 `MESSAGE_BODY_MAX`(`packages/shared/src/messages.ts:4`) 안이라 서버 검증을 통과합니다.
- 대화 멤버가 이런 메시지를 N개 보내면, 그 대화를 연 모든 사용자의 메인 스레드가 이벤트 1회마다 약 N×(30–150) ms 멈춥니다. 이벤트는 `message.created`, `read.updated`, 연결 상태 변화 등입니다. 서브에이전트 측정으로는 N=100일 때 이벤트마다 약 10초 이상입니다.

**영향:** 기밀성·무결성 영향은 없습니다. 인증된 멤버가 다른 멤버 화면의 가용성을 떨어뜨립니다.

**수정 지시**
1. `trimTrailing`에서 열고 닫는 괄호 수를 한 번만 세고, 한 글자를 뗄 때마다 증감합니다(O(n)).
2. `LINK_CANDIDATE`에 시작 경계를 둡니다. 예: `(?<![A-Za-z0-9+.-])`. 또는 후보를 `https?://`로 좁힙니다.
3. `MessageBody`에 `useMemo(() => parseBody(body), [body])`를 쓰고 `MessageItem`을 `React.memo`로 감쌉니다.

**회귀 테스트:** `apps/web/test/conversation/render-perf.test.ts`
- 위 두 입력 각각 `parseBody`가 20 ms 이하인지 단언합니다.
- 기존 `Function_(mathematics)` 괄호 보존 테스트가 계속 통과해야 합니다.

### F-2 · Low · `reset-password` CLI가 열린 WS를 닫지 못함 (S4·NC-21 미충족)

**위치**
- `apps/server/bin/reset-password.ts:16`: 훅 없이 `runResetPassword`를 부릅니다.
- `apps/server/bin/lib/reset-password.ts:33-39`: DB `revoked_at` 갱신만 하고, 훅은 선택 사항입니다.
- 실행 중인 서버의 hub는 같은 프로세스 안의 `sessionRevoked` 이벤트에만 반응합니다(`apps/server/src/modules/realtime/hub.ts:198-201`). 서버에 LISTEN/NOTIFY가 없습니다.

**재현**
1. 사용자 A의 WS가 유휴 상태로 열려 있습니다.
2. 운영자가 `reset-password --email A`를 실행합니다.
3. WS는 5초 뒤에도 열려 있습니다. 다음 팬아웃이나 만료 타이머(`hub.ts:146`, 최대 약 24.8일)가 올 때까지 유지됩니다.

**Low인 이유**
- 전송 경로마다 `sessionAlive`로 다시 확인합니다(`hub.ts:116,136,177,248,254`). 그래서 새 이벤트·본문은 전달되지 않습니다.
- HTTP 요청은 즉시 401입니다.

기존 `test/auth/reset-password.int.test.ts:10`은 훅 호출까지만 단언하므로 이 결함을 잡지 못합니다. 런북 `docs/runbooks/BOOTSTRAP_OWNER.md:51`의 "W-09 전에는 복구 후 서버를 재시작"은 W-09가 병합된 지금 오해를 부릅니다.

**수정 지시:** 둘 중 하나를 고르고, 어느 쪽이든 런북 51행을 고칩니다.
- (a) 권장: `hub.ts`에 5초 이하 주기의 `unref` 타이머 sweep을 둡니다. 모든 연결에 `sessionAlive`를 실행합니다. 수동 SQL이나 복원처럼 프로세스 밖에서 일어난 폐기도 함께 처리됩니다.
- (b) reset 트랜잭션에서 `pg_notify('oms_session_revoked', …)`를 보내고, `main.ts`에서 전용 client로 LISTEN 해 `sessionRevoked`로 연결합니다.

**회귀 테스트:** `apps/server/test/ops/credential-reset.int.test.ts`(NC-21 지정 이름)를 만듭니다. WS를 연결한 채 훅 없이 `runResetPassword`를 실행하고, 5초 안에 close 1008이 오는지 단언합니다.

### F-3 · Low · 초대 수락으로 이메일 존재 여부를 반복 조회할 수 있음 (NC-20)

**위치**
- `apps/server/src/modules/members/repo.ts:96-101`: 이메일이 충돌하면 `rejected`(`commit:false`)를 돌려줍니다. 이 ROLLBACK이 `used_at` 갱신까지 되돌려 token이 살아남습니다.
- `apps/server/src/modules/members/routes.ts:60-61`

**재현**
1. 유효한 초대 token을 가진 사람이 `POST /api/invites/accept`로 기존 이메일을 보냅니다.
2. 응답은 400 `invite_invalid`이고 token은 그대로 남습니다.
3. 새 이메일로 같은 요청을 보내면 201입니다.
4. 이 차이로 이메일 존재 여부를 제한 없이 확인할 수 있습니다. `/api/members`는 이메일을 노출하지 않는데, 이 경로로는 알아낼 수 있습니다.

**Low인 이유:** 유효 token(72시간, owner 발급)이 전제입니다.

**수정 지시:** 충돌 분기에서도 invite 소모를 COMMIT 하고(`{commit:true, value:{ok:false}}`) 같은 오류를 돌려줍니다. 그러면 token 하나당 1회만 조회할 수 있습니다.

**회귀 테스트:** `invite-accept-input.int.test.ts`
- 기존 이메일 → 400
- 그 뒤 같은 token에 새 이메일 → 400

### F-4 · Low · 퍼센트 인코딩 경로로 S5 `Cache-Control: no-store`를 우회함

**위치:** `apps/server/src/http/security.ts:75-76`. 원문 `request.url` 접두사로 판정하지만, 라우터는 `/%61pi/...`를 `/api/...`로 디코드해 매칭합니다.

**재현(메인에서 직접 실행, `dev/active/p1-w15-security/nostore.ts`, 메모리 `app.inject`)**
- `GET /api/healthz` → 200, `cache-control: no-store`
- `GET /%61pi/healthz` → 200, `cache-control` **없음**

멤버가 본문에 `https://<host>/%61pi/sync` 같은 링크를 걸고 피해자가 클릭하면 Lax 쿠키가 실린 GET이 나갑니다. 그러면 본문이 든 인증 JSON이 브라우저 디스크 캐시에 남을 수 있습니다. SW에는 저장되지 않습니다. 런타임 `put`이 없기 때문입니다(`apps/web/src/features/pwa/sw-routing.ts:19-22`).

**수정 지시:** 판정 기준을 `request.routeOptions.url`(매칭된 패턴)로 바꿉니다. `app.ts:100`이 이미 이 값을 씁니다. 미매칭 요청에는 `decodeURI` 정규화를 적용합니다.

**회귀 테스트:** `auth-flow.unit.test.ts`에서 `GET /%61pi/healthz`의 응답이 `no-store`인지 단언합니다.

### F-5 · Low · 잘못된 URL 인코딩 응답이 S6 헤더·Host 가드·오류 형식을 모두 우회함

**위치:** `apps/server/src/app.ts:125`. `Fastify({...})`에 `frameworkErrors` 핸들러가 없습니다.

**재현(메인에서 직접 실행)**
- `GET /%zz` → 400
- CSP·nosniff·Referrer-Policy 헤더가 **없습니다**.
- 본문이 `{"error":"Bad Request","code":"FST_ERR_BAD_URL","message":"'/%zz' is not a valid url component",...}`로, 요청 경로를 반사합니다.
- 허용되지 않은 Host(`evil.test`)에서도 같은 응답이 나갑니다(메인 재현). 같은 Host로 `/api/healthz`를 요청하면 `host_not_allowed`이므로, NC-04 가드보다 앞에서 처리된다는 것이 확인됩니다.

**Low인 이유:** JSON content-type이고 퍼센트 인코딩 상태라 실행 가능한 XSS는 아닙니다. 다만 S6 "모든 응답"과 TRD §3 오류 형식(`{error:{code,request_id}}`)을 위반합니다.

**수정 지시:** `frameworkErrors: (err, req, reply) => …`에서 S6 헤더를 직접 설정하고 `{error:{code:'invalid_request',request_id}}`로 응답합니다.

**회귀 테스트:** `GET /%zz`에 대해 다음을 단언합니다.
- 400
- `error.code === 'invalid_request'`
- CSP·`nosniff`·`no-referrer` 헤더 존재
- 본문에 원문 URL 미포함

### F-6 · Low · S12(복원 뒤 세션·미사용 초대 무효화) 미구현

**위치:** `tools/restore-drill*`와 `docs/runbooks/RESTORE_DRILL.md` 어디에도 S12 단계가 없습니다(grep 0건).

**Low인 이유:** 지금 도달할 수 없습니다. 드릴은 합성 데이터만 쓰고 서비스를 재개하지 않으며, 운영 복원은 별도 승인 사항입니다(`RESTORE_DRILL.md:73`).

**수정 지시:** 운영 복원 절차를 승인하기 전에 다음을 넣습니다.
1. `RESTORE_DRILL.md`에 "서비스 재개 전" 단계를 추가합니다.
   - `UPDATE sessions SET revoked_at=now() WHERE revoked_at IS NULL`
   - `UPDATE invites SET revoked_at=now() WHERE used_at IS NULL AND revoked_at IS NULL`
2. 드릴 대조 항목에도 이 단계를 넣습니다.
3. 비활성화 목록을 다시 적용하는 방식은 PRD ⚖️-3이 결정되면 정합니다.

### 강화 권고 (도달 가능한 위반 없음, 심각도 없음)

**H-1. 라우트 레지스트리가 `account` 라우트의 가드를 강제하지 않음**
- `apps/server/src/http/access.ts:64-72`는 `admin`·`conversation`·`message`만 표시된 가드를 요구합니다. `{access:'account'}`는 `preHandler` 없이도 등록됩니다. 이렇게 등록되면 인증 없이 실행되고, CSRF 검사(`auth/guards.ts:30-33`)도 건너뜁니다.
- 현재는 모든 account 라우트에 `accountGuard`가 붙어 있습니다.
- `sync/routes.ts:96-104`의 snapshot과 `PUT /api/read-state`는 DEV_DESIGN §2-4에서 `conversation` 등급인데 `account`로 선언돼 있습니다.
- 권고:
  1. `markAccountGuard`를 만들어 account 등급에 강제합니다.
  2. 위 두 라우트를 `conversation` 등급으로 바꿉니다.
  3. 가드 없는 account 라우트가 있으면 기동 시 실패하는지 테스트합니다.

**H-2. owner 자기 비활성화 판정이 대소문자를 구분함**
- `members/routes.ts:71`의 `targetId === actor.id`는 대문자 UUID를 놓칩니다.
- 도달할 수는 없습니다. 마지막 owner 검사(`members/repo.ts:48-55`)가 409를 반환하고, 두 번째 owner를 만드는 경로가 없습니다.
- 권고: 비교 전에 소문자로 정규화하거나 SQL에서 uuid로 비교합니다.

**H-3. 관찰 사항**
- `apps/server/src/main.ts:19`의 `pg.Pool`에 `error` 리스너가 없습니다. PG가 재시작되면 프로세스가 크래시하고 raw stack을 출력합니다(TM-LOG-02와 관련).
- WS 프레임 속도와 연결 수에 제한이 없습니다. 정본에도 이 통제가 없습니다.
- `apps/server/src/app.ts:125`의 `logger:false`가 @fastify/websocket 내부 로그(url 포함)를 막는 유일한 통제입니다. logger를 켜면 다시 검토해야 합니다.

## 2. 점검 1–8 결론

| # | 항목 | 결론 | 근거 |
|---|---|---|---|
| 1 | 인증·세션 | 문제 없음 (F-2 Low 제외) | 아래 1번 |
| 2 | CSRF·Origin·Host | 문제 없음 (F-5 Low: 프레임워크 오류 응답이 Host 가드보다 앞섬) | 아래 2번 |
| 3 | 인가·IDOR | 문제 없음 (F-3 Low, H-1·H-2 권고) | 아래 3번 |
| 4 | XSS·렌더 | XSS 문제 없음. F-1 Medium(DoS), F-4·F-5 Low(S5·S6 헤더) | 아래 4번 |
| 5 | 클라이언트 저장 | 문제 없음 | 아래 5번 |
| 6 | 로그·계측 누출 | 문제 없음 (H-3 관찰) | 아래 6번 |
| 7 | 운영 경계 | 문제 없음 (F-2·F-6 Low) | 아래 7번 |
| 8 | 의존성 | 문제 없음 (dev moderate 1건) | 아래 8번 |

**1. 인증·세션**
- argon2id 파라미터가 S9와 같습니다: m=19456, t=2, p=1, tag 32, salt 16, `timingSafeEqual`(`auth/password.ts:7-13,100`).
- S1 로그인 제한
  - 키는 `normalizeEmail`(trim·NFC·소문자)과 전역입니다.
  - IP·프록시 헤더는 쓰지 않고 `trustProxy`가 꺼져 있습니다.
  - 직렬 큐로 동시 요청 우회를 막습니다(`service.ts:89-108`). 이는 w06a P1 수정 `c2f5f80`이 유지된 것입니다.
  - 전역 20회에 걸리면 owner도 잠기는 것은 S1의 설계상 수용입니다.
- 계정 열거: 없는 계정에도 더미 해시를 돌리고 같은 401을 돌려줍니다(`service.ts:79-83`).
- 세션 고정: 로그인·초대 수락 때 새 32바이트 token을 발급하고, 제시된 이전 세션을 폐기합니다(`service.ts:123-138`).
- 세션 수명
  - sliding 30일, 절대 90일입니다(`service.ts:8-9,28-30,145`).
  - 폐기된 세션은 `touchSession`으로 되살릴 수 없습니다(`auth/repo.ts:74`).
  - WS는 연장하지 않는 `peek`을 씁니다(S7).
- S4: 해시 교체와 전 세션 폐기를 한 트랜잭션에서 합니다(`bin/lib/reset-password.ts:28-38`). WS close는 F-2입니다.
- 쿠키
  - `__Host-oms_session`, HttpOnly, Secure(상수), SameSite=Lax, Path=/, Domain 없음입니다(`auth/routes.ts:10-16`, `guards.ts:8`).
  - 알 수 없는 앱 옵션이 들어오면 기동 시 거부합니다(`app.ts:84-90`).
  - 세션 token은 DB에 SHA-256 해시만 저장합니다.

**2. CSRF·Origin·Host**
- 상태 변경 라우트 14개를 메인이 `app.(post|put|patch|delete)` grep으로 직접 전수 확인했습니다.
  - public 2개(`POST /api/auth/login`, `POST /api/invites/accept`)는 Origin만 검사합니다.
  - account 3개: logout, `POST /api/dms`, `PUT /api/read-state`(+ `conversationRefGuard`)
  - admin 4개: `POST /api/conversations`, `/api/invites`, `/api/invites/:id/revoke`, `/api/admin/members/:user_id/deactivate`
  - conversation·message 5개: join, `DELETE .../membership`, 메시지 POST·PATCH·DELETE
  - 12개 모두 `accountGuard`(세션 + `X-CSRF-Token` `timingSafeEqual`)를 거칩니다.
- Origin
  - 문자열 정확 일치에 `URL.origin` 재확인까지 합니다. Origin이 없거나 `null`이면 거부합니다(`security.ts:29-36`).
  - 비GET 요청 전체에 root `onRequest`에서 검사합니다.
- Host: 허용 목록으로 검사합니다(`security.ts:19-26,54-55`).
- WS handshake: Origin을 정확히 비교하고 쿠키 `peek`을 합니다. URL token은 받지 않습니다(`realtime/gateway.ts:69-73`).
- GET 부작용은 sliding touch 외에 없습니다. CORS 플러그인도 없습니다.

**3. 인가·IDOR**
- `conversation`·`message`·`admin` 등급은 레지스트리가 표시된 가드를 강제합니다(`access.ts:64-72`). `account` 등급의 공백은 H-1입니다.
- 메시지 수정·삭제는 `lockOwn`이 멤버십을 확인한 뒤 `author_id`를 확인합니다(`messages/repo.ts:226-236`).
- admin은 요청마다 DB에서 역할을 다시 읽어 owner 여부를 판정합니다(`guards.ts:42-47`).
- 나간 대화: 접근 SQL이 `left_at IS NULL`을 요구합니다(`conversations/repo.ts:36-39`).
- 비활성 사용자: `peek`이 `status='active'`를 요구하고, 비활성화할 때 세션을 일괄 폐기합니다.
- 모든 요청 스키마가 `.strict()`입니다. actor는 항상 `requireAuth`에서 가져옵니다.
- promote·demote 라우트가 없고, 마지막 owner는 `FOR UPDATE`로 보호합니다.
- WS 클라이언트 프레임은 subscribe·unsubscribe 두 가지뿐입니다(`packages/shared/src/realtime.ts:17-20`). 쓰기는 모두 HTTP로만 합니다.
- 구독·replay·팬아웃마다 세션과 멤버십을 다시 확인합니다(`hub.ts:125-140,162-187,211-230`).

**4. XSS·렌더**
- `dangerouslySetInnerHTML`·`innerHTML`·`outerHTML`·`insertAdjacentHTML`·`document.write`·`new Function`·`eval` 0건입니다. 메인이 `apps/web/src`·`packages/shared/src`를 직접 grep했습니다. 데이터로 만든 `href`/`src`는 `MessageBody.tsx:10` 하나이고, 그 값은 `safeLinkHref`(`render.ts:56`)에서만 나옵니다.
- 본문 렌더 경로는 하나입니다: `MessageItem` → `MessageBody` → `parseBody`, React 텍스트 노드로만 렌더합니다.
- `safeLinkHref`는 `http:`·`https:`이고 host가 있을 때만 링크로 만듭니다(`render.ts:37-49`).
- `rel="noopener noreferrer"`가 있습니다(`MessageBody.tsx:10`).
- 이름류는 JSX 텍스트로만 렌더합니다.
- S6 CSP·nosniff·Referrer-Policy 값이 정본과 같습니다(`security.ts:5-10`). 200·400·404 응답 모두에 붙는 것을 메모리 inject로 확인했습니다. 예외는 F-5입니다.

**5. 클라이언트 저장**
- `localStorage`
  - checkpoint 한 곳(`features/sync/checkpoint.ts`)에서만 씁니다.
  - 키는 `oms.cp.<userId>`이고, 값은 음이 아닌 안전 정수만 씁니다. 형식이 틀리면 삭제합니다.
- sessionStorage·IndexedDB는 0건입니다.
- CSRF token은 클로저 메모리에만 있고 401이면 비웁니다.
- 서비스 워커
  - `/api`·WS·비GET·교차 출처 요청을 우회합니다.
  - 런타임 캐싱 없이 precache만 하고, 탐색 요청은 network-first입니다.
  - 캐시 이름이 목록 해시라 버전이 바뀌면 이전 캐시를 삭제합니다.
  - 해시 없는 셸 파일로 생기는 위험은 network-first와 `cache:'reload'`(`sw.ts:28`)로 막습니다.
- 초대 token
  - `useState` 메모리에만 둡니다.
  - 마운트 즉시 `history.replaceState`로 URL 해시를 지웁니다(`InviteAccept.tsx:46,57-60`).
- 401·계정 전환
  - `end('unauthorized')`·`adoptAccount`·`clearCheckpoints`가 실행됩니다(`data/http-source.ts:144-166,378`).
  - signed-out이 되면 AppShell이 언마운트되고 WS를 닫습니다.
  - 관찰: 로그아웃 UI를 부르는 곳이 아직 없습니다(P0 UI 스펙 범위 밖).

**6. 로그·계측 누출**
- 로거 설정
  - Fastify는 `logger:false`(`app.ts:125`)입니다.
  - ops 로거는 허용 필드만 남기고 200자 상한을 둡니다(`ops/logger.ts:5-35`).
  - 라우트는 패턴만 기록하고, `request_id`는 서버가 만든 UUID입니다.
- 오류 처리기는 `{code, request_id}`만 응답하고 stack·SQL은 싣지 않습니다(`app.ts:136-140`, `errors.ts:24-31`). 예외는 F-5입니다.
- `console.*` 사용
  - 서버·웹·shared 소스 모두 0건입니다.
  - CLI는 고정 문구와 SQLSTATE만 출력합니다(`bin/lib/cli.ts:76-88`).
- `check:log-leak`은 int 테스트 stdout·stderr와 HTTP·WS·CLI 카나리아를 덮습니다. 운영 stdout 파일과 PG 로그는 NC-22 QA 범위입니다.

**7. 운영 경계**
- 바인드
  - `HOST`가 정확히 `127.0.0.1`이 아니면 기동을 거부합니다(`bind.ts:12-16`).
  - listen 뒤 실제 주소를 다시 검사합니다(`bind.ts:39-46`).
  - 이 값을 우회하는 다른 env 경로는 없습니다.
  - `bind.int.test.ts`가 통과합니다.
- `bootstrap-owner`·`reset-password` 비밀번호 입력
  - TTY echo를 끄고 받거나 stdin 첫 줄로만 받습니다. argv·env로는 받지 않습니다(`secret-input.ts:18-66`).
  - 원격 라우트에서 import하지 않습니다.
- 복원 드릴 자격 증명과 덤프
  - `umask 077`, `mktemp -d` 아래 600 권한 env 파일을 `docker exec --env-file`로만 넘깁니다. argv·출력에는 넣지 않습니다(`restore-drill.sh:7,43-45`).
  - 덤프는 trap에서 삭제합니다.
  - 테스트 DB 가드: 호스트는 127.0.0.1/localhost, DB 이름은 `_test` 접미사, role은 `ohmyslack_test`, 스키마 이름은 정규식으로 제한합니다(`tools/assert-test-db.ts:13-34`, `restore-drill/cli.ts:23-33`).
- CI(`.github/workflows/ci.yml`)
  - `permissions: contents: read`입니다.
  - `pull_request` 트리거이고 `pull_request_target`이 아닙니다.
  - 비밀은 CI 전용 더미 PG 비밀번호뿐입니다.
  - action은 `@v4` 태그로만 고정돼 있습니다. SHA 고정은 없어 TM-SUP-03 Low가 유지됩니다(NC-27).

**8. 의존성**
- `pnpm audit --prod`: **No known vulnerabilities**(EXIT=0)
- `pnpm audit`(dev 포함): moderate 1건. `minimatch >=7 <11.0.1`, eslint 경유, GHSA-g3hv-75wg-m249
- 신규 직접 의존성: P1 기준점 `98bf91c` 대비 `@fastify/websocket 11.3.7` 1개입니다(정확한 버전 고정). `git diff 98bf91c -- */package.json`으로 확인했습니다.
- 직접 의존성은 전부 정확한 버전으로 고정돼 있습니다.
  - server: `@fastify/cookie 11.1.5`, `@fastify/websocket 11.3.7`, `fastify 5.12.8`, `pg 8.23.1`, `zod 4.6.7`
  - web: `react`·`react-dom 19.3.1`
  - shared: `zod 4.6.7`
- argon2는 Node 26 내장이라 외부 의존성이 없습니다. 빌드 스크립트는 `onlyBuiltDependencies: esbuild`만 허용합니다.

## 3. THREAT_MODEL 잔여 위험 Medium 13건 현재 상태

| ID | 위협 | 상태 | 근거 |
|---|---|---|---|
| TM-WEB-02 | `/api` 응답이 HTTP 디스크 캐시에 남음 | **해소(부분)** | S5 `no-store`(`security.ts:76`). 퍼센트 인코딩 우회는 F-4 Low |
| TM-WEB-06 | 이름류 XSS | **해소** | JSX 텍스트로만 렌더, 위험 sink 0, S6 CSP |
| TM-HTTP-03 | 쿠키 속성 오설정 | **해소** | `__Host-` 접두사, Secure 상수, 옵션 거부(`app.ts:84-90`), `cookie-attrs.int.test.ts` 통과. Serve HTTPS 실측은 QA |
| TM-HTTP-05 | 로그인 제한이 출처 IP로 퇴화 | **해소** | S1 계정·전역 키, IP·헤더 미사용, 직렬 큐 |
| TM-HTTP-08 | 초대 수명·폐기·시도 제한 | **해소(부분)** | 72시간·CSPRNG·SHA-256·revoke 라우트·원자적 1회 사용. 수락 시도 제한은 없고, 이메일 열거는 F-3 Low |
| TM-HTTP-16 | 자격 증명 복구 뒤 세션 유지 | **해소(부분)** | DB 세션 전부 폐기. CLI 경로 WS close 미충족은 F-2 Low |
| TM-DB-01 | PG 포트 LAN 노출 | **해소(사실 확인)** | S13: `127.0.0.1:5432`(2026-11-07 `docker port`), `TAILSCALE_SERVE.md:32`. 저장소 밖이라 QA에서 재확인 |
| TM-DB-04 | PG 서버 로그에 이메일·본문 | **유지** | shared-infra 설정 사안(needs_validation). 대부분의 unique 충돌은 `ON CONFLICT`로 흡수됨 |
| TM-LOG-02 | 로거를 거치지 않는 출력 | **유지** | `console` 0, `logger:false`. 다만 `pg.Pool` error 리스너가 없어 크래시 시 raw stack이 나오고, 운영 stdout 파일 수집 정책이 없음(H-3) |
| TM-BAK-01 | 백업 보존·권한·암호화 | **유지** | PRD ⚖️-3 미결. 드릴 덤프는 700 디렉터리, 종료 시 삭제 |
| TM-BAK-02 | 복원으로 세션·초대·계정 부활 | **유지** | S12는 결정됐지만 미구현(F-6 Low). 운영 복원은 승인 전 미실행 |
| TM-MAC-02 | 맥 사용자 권한 악성 프로세스 | **유지(수용)** | 앱 범위 밖. `RESTORE_DRILL.md:68`에 FileVault 권고 기재 |
| TM-SUP-02 | 개발 의존성 취약점 | **유지** | dev moderate 1건(minimatch, eslint 경유). `--prod` 0건 |

악화된 항목은 없습니다. 해소 4, 부분 해소 3, 사실 확인으로 해소 1, 유지 5(수용 1 포함)입니다.

## 4. 이전 리뷰 지적의 해결 여부

중복 지적은 하지 않고 해결 여부만 확인했습니다.

| 출처 | 지적 | 상태 |
|---|---|---|
| p1-w06a-review r1 P1 | 동시 로그인으로 S1 우회 | 해결(`c2f5f80`, 직렬 큐 유지) |
| p1-w06a-review r2 P1 | 빌드된 dist에서 shared의 zod 미해석 | 해결(`7b83c00`, `apps/server/package.json` `zod 4.6.7`) |
| p1-w09b-review P1 | replay 도중 퇴장해도 본문 전송 | 해결(`38518a6`, `hub.ts:211-230` 재확인) |
| p1-w09b-review P2 | 답글 수 live 팬아웃 | 보안 무관(기능), 이월 상태 유지 |
| p1-ops-server r1 P2 | 계측 문자열 enum | 해결(`0796068`) |

## 5. needs_validation (심각도 없음, 배포·QA 확인 필요)

1. **정적 UI 서빙 코드가 없습니다.** `GET /`이 404 JSON입니다. 그래서 `index.html`·`sw.js`·`/assets/*`에 S6 헤더가 붙는지 지금 검증할 수 없습니다. 서빙을 추가할 때는 같은 root 인스턴스에 등록하고, 헤더 테스트에 `GET /`·`/sw.js`를 추가해야 합니다.
2. **Host 헤더:** Serve가 전달하는 Host가 `ALLOWED_ORIGIN` 호스트와 정확히 일치하는지 확인해야 합니다(`:443` 포함 여부).
3. **브라우저 동작:** 다음 세 가지를 QA에서 확인해야 합니다.
   - iOS Safari·PWA가 같은 출처 POST·PUT·PATCH·DELETE에 `Origin`을 보내는지
   - CSP `connect-src 'self'` 아래에서 `wss://` 연결이 되는지
   - 실제 Set-Cookie 속성(NC-08 QA)
4. **HSTS:** Serve 쪽 주입 여부를 확인해야 합니다(S6 요구 항목은 아님).
5. **빌드 산출물:** `dist/index.html`에 inline script가 없는지 확인해야 합니다. 소스 기준으로는 없습니다.
6. **CLI 원격 DB:** `bootstrap-owner`·`reset-password`는 셸의 `DATABASE_URL`을 호스트 가드 없이 그대로 씁니다. 실수 위험은 운영 환경에 달려 있습니다.
7. **PG 서버 로그 설정:** TM-DB-04 참조.

## 6. 수정 레인 지시안 (Jarvis용)

PASS 판정이라 차단 요소는 아닙니다. G1 전에 아래 레인으로 정리할 것을 권고합니다.

| 레인 | 범위(쓰기 경로) | 항목 | 완료 기준 |
|---|---|---|---|
| fix-w15-web | `apps/web/src/features/conversation/{render.ts,MessageBody.tsx,MessageItem.tsx}`, `apps/web/test/conversation/` | F-1 | 4000자 악성 입력 2종 각각 `parseBody` 20 ms 이하. 기존 렌더·링크 테스트 GREEN. RED→GREEN 기록 |
| fix-w15-http | `apps/server/src/{app.ts,http/security.ts,http/access.ts}`, `modules/sync/routes.ts`, `modules/members/routes.ts`, `apps/server/test/http/` | F-4, F-5, H-1, H-2 | `/%61pi/healthz`가 no-store. `/%zz`가 S6 헤더와 `invalid_request`. 가드 없는 account 라우트면 기동 실패. 대문자 self UUID면 409 |
| fix-w15-auth | `apps/server/src/modules/{realtime/hub.ts,members/repo.ts}`, `apps/server/src/main.ts`(LISTEN을 택한 경우), `apps/server/test/{ops,members}/`, `docs/runbooks/BOOTSTRAP_OWNER.md` | F-2, F-3 | `credential-reset.int.test.ts`에서 훅 없이 reset하면 5초 안에 1008. 기존 이메일로 수락하면 token이 소모됨. 런북 51행 갱신 |
| fix-w15-ops-doc | `docs/runbooks/RESTORE_DRILL.md`, `tools/restore-drill/compare.ts`(선택) | F-6 | 서비스 재개 전 세션·미사용 초대 무효화 단계와 대조 항목 추가 |

공통 조건
- `pnpm verify` EXIT=0
- Codex `/codex:review` 통과
- `dev/active/`는 커밋하지 않음

## 부록 — 델타 리뷰 — 5eda7e7 (W-18–W-23)

> 기준 커밋: `main 5eda7e7`(worktree `p2s1-secreview-delta`). 작성일 2026-11-13. 읽기 전용 리뷰라 코드는 바꾸지 않았습니다. 위 본문(기준 `3e83e47`)은 수정하지 않았습니다.
> 목적: G1 조건 ④(DEV_DESIGN 「Security 리뷰 미해결 Critical·High 0건」). 기존 리뷰 뒤에 추가된 봇·첨부·푸시(`14aaf82` 이후, W-18–W-23)를 다룹니다.
> 참고 출처: 일반 관념, OWASP ASVS, RFC 8030/8291/8292(공개 표준).

### D-1. 범위

| 영역 | 대상 |
|---|---|
| 봇 | `apps/server/src/modules/bots/**`, `apps/server/bin/bot-admin.ts`, 봇 리스너(루프백 `BOT_PORT`) HTTP·WS, B9 분리, `rate-limit.ts`, 가시성 필터(`joined_seq`·숨김 스레드), 봇 채널 참여(TM-BOT-04) |
| 첨부 | `apps/server/src/modules/attachments/**`, 업로드 body 상한, 매직 바이트 판정, Range(206·416), `access: attachment` IDOR, 응답 헤더, 보존·미결속 삭제, 웹 이미지·오디오 렌더 경로 |
| 푸시 | `apps/server/src/modules/push/**`, `apps/server/bin/vapid-keygen.ts`, endpoint 허용목록, VAPID 주입·미설정 동작, outbound 전송, payload(TR-SEC-15), 로그, 세션 폐기 시 구독 삭제 |
| 웹 SW | `apps/web/src/features/pwa/{sw.ts,sw-routing.ts,push-notify.ts}`: `/api/**` 우회, 첨부 미캐시, 알림 탭 이동 URL |
| 범위 밖 | `integrations/hermes-plugin/**`(별도 레인), TRD §6-1-1 문서 첨부(계약만 있고 미구현) |

### D-2. 방법

- 소스 정적 분석을 기본으로 했습니다. 읽기 전용 서브에이전트 3개(봇 / 첨부 / 푸시+SW)가 병렬로 조사했고, 메인이 모든 채택 항목의 file:line을 직접 다시 확인했습니다.
- 기존 통합 테스트를 테스트 DB(`.env.test`, 포트 0)에서 실행했습니다: `apps/server/test/{bots,attachments,push}` 15 파일·73 테스트 PASS(EXIT 0).
- 새 공격 코드·독립 실행형 PoC는 만들지 않았습니다. 재현이 필요한 가설은 `needs_validation`으로 남겼습니다. 운영 서버·운영 DB·운영 `.env`에는 접근하지 않았습니다.
- 심각도 기준은 위 본문과 같습니다. 노출 가정: 메인 리스너는 tailnet 전용 Serve, 사용자는 1인(owner)과 초대 멤버, 봇 리스너는 `127.0.0.1` 루프백. 이 가정에 기대는 판정은 표의 「영향」 열에 적었습니다.

### D-3. 발견 표

| ID | 심각도 | 위치 | 근거 | 영향 | 권고 | 검증 방법 |
|---|---|---|---|---|---|---|
| SR-D-01 | Medium | `apps/server/src/modules/attachments/routes.ts:129-132`, `:157`(사람), `apps/server/src/modules/bots/routes.ts:119`(봇), `apps/server/src/http/security.ts:54-62`, `apps/server/src/modules/bots/listener.ts:56-66` | 업로드 캡슐 범위는 `addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: ATTACHMENT_MAX_BYTES })`로 본문 전체(최대 10 MiB)를 메모리에 받습니다. 인증(`account`·봇 토큰)은 preHandler에 있어 본문 파싱 **뒤**에 돕니다. 본문 앞 단계(onRequest)는 메인이 Host·Origin, 봇이 Host·Origin/Cookie 부재만 봅니다 | 세션·토큰 없는 요청도 10 MiB를 버퍼링시킨 뒤 401을 받습니다. 동시 N건이면 N×10 MiB 메모리 압박(가용성). 가정: 메인은 tailnet 기기만 도달하고 Origin은 브라우저 밖 클라이언트가 위조 가능, 봇 쪽은 같은 기기의 로컬 프로세스만 도달. 기밀성·무결성 영향 없음. 이 가정이 깨지면(공개 노출) High로 올려야 합니다 | 업로드 범위에 `onRequest`(또는 `preParsing`) 인증 선판정을 추가해 본문을 읽기 전에 401로 끊습니다. 사람: 세션 쿠키 검증, 봇: `hasBotTokenShape`+`verifyToken`. 공용 `registerUploadRoute`에 `preParsing` 훅 인자를 추가하는 방식이 두 경로를 함께 닫습니다 | needs_validation. 통합 테스트: 인증 없이 `Content-Length: 10485760` 업로드 시 본문 전송 전 401로 끝나는지(응답 시점·서버 수신 바이트) 확인. 직접 덮는 기존 테스트 없음 |
| SR-D-02 | Low | `apps/server/src/modules/attachments/routes.ts:154-159`, `apps/server/src/app.ts:212`(로그인 limiter만), 대조 `apps/server/src/modules/bots/routes.ts:119`·`rate-limit.ts:6-10` | 사람 업로드에는 건수·바이트 rate limit과 사용자별 미결속 쿼터가 없습니다. 봇만 10건/분·100 MiB/일입니다. THREAT_MODEL TM-ATT-03이 「사람 계정 일 총량은 현재 통제 없음」으로 이미 기록했고, 같은 행의 「★사람 동시 업로드 2건」 통제는 서버·웹 코드에서 찾지 못했습니다 | 인증된 멤버(또는 탈취 세션·고장 클라이언트)가 반복 업로드로 공용 PG를 채웁니다. 미결속분은 1시간 뒤 5분 주기 정리로 지워지지만 결속분은 보존 기한(30/90일)까지 남습니다. 가정: 멤버는 초대된 소수 | 사람 업로드에도 사용자별 limiter(봇과 같은 구조)와 미결속 개수·바이트 상한을 둡니다. 「동시 업로드 2건」은 구현 위치를 정하거나 TM-ATT-03에서 내립니다 | **해소(#139, 48cee4d)**: 사람 업로드 사용자별 30건/분·500 MiB/24h(선언 길이, 본문 전 기록), 미결속 20건·200 MiB, 동시 2건. `attachments/upload-limits.ts`. 근거 테스트 `human-upload-limits.int.test.ts`·`human-upload-limit.unit.test.ts` |
| SR-D-03 | Low | `apps/server/src/modules/attachments/sniff.ts:22`, `:125`, `apps/server/migrations/0003_attachments.sql:13-15` | PNG IHDR의 `readUInt32BE(16/20)`(최대 4,294,967,295)와 Xing 프레임 수로 계산한 `durationMs`를 범위 검사 없이 저장합니다. 열은 `integer`(int4, 최대 2,147,483,647)입니다 | 조작된 PNG·mp3 업로드가 INSERT에서 numeric out of range → 처리되지 않은 DB 오류 → 500. 저장 0이라 데이터 손상은 없고 인증된 사용자만 가능합니다 | 판정 결과에서 int4 범위 밖(또는 현실 상한 밖) 값은 `null`로 바꾸거나 415로 거부합니다 | needs_validation. 단위 테스트: width `0x80000000` PNG의 `sniff` 결과가 범위 안이거나 null, 통합 테스트: 업로드가 4xx |
| SR-D-04 | Low | `apps/server/src/modules/attachments/service.ts:70-75`, 대조 `apps/server/src/modules/bots/routes.ts:109-115` | 사람 다운로드 가드는 첨부의 대화로 `assertAccess(read)`만 판정하고 `messageId === null`(미결속)일 때 업로더 여부를 보지 않습니다. 봇 경로는 「미결속은 업로더만」을 추가로 강제합니다 | 같은 대화의 다른 멤버가 미결속 첨부 UUID를 알면 결속 전(최대 1시간) 파일을 읽습니다. UUID v4(`service.ts:56` `randomUUID`)라 추측은 불가능하고, 대화 멤버라 결속 뒤에는 어차피 볼 수 있습니다. 사람·봇 규칙 비대칭이 주된 문제입니다 | 사람 가드에도 `meta.messageId === null && meta.uploaderId !== userId`이면 404를 적용하거나, 현재 동작을 TRD §6-1에 의도로 적습니다 | 통합 테스트: 멤버 B가 A의 미결속 첨부 GET → 404 |
| SR-D-05 | Low | `apps/server/src/modules/push/service.ts:137-141`, `apps/server/src/modules/push/repo.ts:76-86`, `apps/server/migrations/0004_push.sql:15-16`, 전송 루프 `service.ts:121-128` | 구독 등록은 허용목록 판정 뒤 바로 upsert합니다. 고유 키는 `endpoint` 하나뿐이고 사용자·세션별 구독 수 상한이 없습니다. 전송은 전역 `chain`에서 대상별로 직렬 `await` 합니다(타임아웃 10초) | 인증된 멤버가 허용 호스트의 임의 경로로 구독을 대량 등록하면, 그 멤버가 수신자인 메시지마다 outbound 요청이 그만큼 직렬로 나가 다른 사용자 알림이 지연됩니다. 404/410 응답은 행을 지우므로 영향은 상대 응답에 달려 있습니다. SSRF는 아닙니다(허용목록) | 사용자(또는 세션)당 구독 상한(예: 세션당 1, 사용자당 소수)을 두고 초과 시 가장 오래된 행을 지웁니다 | **해소(#140, 59a61d6)**: 세션당 1·사용자당 5(`PUSH_SUBSCRIPTIONS_PER_USER`, 초과분은 오래된 순 삭제). 근거 테스트 `subscription-limits.int.test.ts`·`subscription-race.int.test.ts` |
| SR-D-06 | Low | `apps/server/bin/lib/reset-password.ts:33-36`, `apps/server/src/modules/members/repo.ts:51-56`, 대조 `apps/server/src/modules/auth/repo.ts:92-97`, 전송 필터 `apps/server/src/modules/push/repo.ts:63-64` | 로그아웃·세션 폐기는 같은 SQL에서 `push_subscriptions`를 지웁니다. 반면 `reset-password` CLI와 멤버 비활성화는 `sessions.revoked_at`만 갱신하고, 구독 삭제는 (CLI는 다른 프로세스라 닿지 않는) 이벤트나 비동기 작업에 의존합니다 | TRD §6-2 「세션 폐기 시 구독 함께 삭제」와 어긋나 행이 남습니다. 다만 전송 쿼리가 `s.revoked_at IS NULL`·`u.status='active'`를 요구해 남은 행으로는 알림이 나가지 않습니다(fail-closed). 실질 노출 없음 | 두 경로의 트랜잭션 안에서 `DELETE FROM push_subscriptions WHERE user_id = $1`(또는 폐기 세션 ID)를 함께 실행합니다 | **해소(#140, 59a61d6)**: reset-password·멤버 비활성화 트랜잭션에서 그 사용자 구독 삭제. 근거 테스트 `reset-password.int.test.ts`·`deactivate-push.int.test.ts` |
| SR-D-07 | Low | `apps/server/src/modules/bots/routes.ts:251-253`, `:262-264`, `apps/server/src/modules/bots/ws.ts`, `apps/server/src/modules/bots/repo.ts:164-165` | 봇 rate limit은 생성·수정·업로드(`rateGuard`/`uploadRateGuard`)에만 있습니다. `me`·history·replies·sync·snapshot·read-state·WS 연결에는 없습니다. 형식이 맞는 토큰 요청마다 `last_used_at` UPDATE가 1회 실행됩니다 | 유효 토큰 보유자가 DB 읽기·쓰기를 무제한 일으킵니다. 토큰은 루프백 전용·owner 소유라 영향은 자기 서버 부하로 한정됩니다(TM-BOT-07 범위) | 읽기 경로에 느슨한 상한 또는 WS 동시 연결 상한을 두고, `last_used_at`은 분 단위로만 갱신합니다. 허용한다면 TM-BOT-07에 명시합니다 | **부분 해소(#141, 396545a)**: WS 토큰당 동시 3(초과 close 1013), `last_used_at` 분 단위 갱신, 폐기 경합 재평가(UPDATE…RETURNING). 읽기 상한은 어댑터 429 처리(Retry-After 존중·429에서 cursor 미전진) 후 재도입 — 후속. 근거 테스트 `bot-read-limit.int.test.ts`(WS 상한·읽기 회귀) |
| SR-D-08 | Info | `apps/server/src/modules/bots/repo.ts:165`, `apps/server/migrations/0002_bots.sql:20`, `apps/server/src/modules/bots/token.ts:10-16` | 토큰 비교가 상수 시간 비교가 아니라 `token_hash = $1` 인덱스 동등 비교입니다 | 원문은 CSPRNG 32바이트이고 비교 대상은 SHA-256 해시라 타이밍 오라클이 실용적이지 않습니다. 조치 불필요 | 설계 근거로만 남깁니다 | 해당 없음 |
| SR-D-09 | Info | `apps/server/src/modules/attachments/sniff.ts:49`, `:85-92`, `apps/server/src/modules/attachments/routes.ts:98-102`, `:39`, `:114-117` | JPEG(`FF D8 FF`)·mp3(프레임 헤더 1개) 판정이 앞부분 위주라 뒤에 다른 내용이 붙은 폴리글랏이 저장될 수 있습니다. 이미지 EXIF도 그대로 저장·제공합니다 | 응답이 판정 형식 고정 Content-Type·`nosniff`·`sandbox; default-src 'none'`·`no-store`이고 SVG·HTML이 허용목록에 없어 같은 출처 스크립트 실행 경로는 없습니다. EXIF(위치 등)는 대화 멤버에게 보입니다 | 현행 유지. EXIF 노출은 정책으로 문서화합니다 | `attachment-headers.int.test.ts` "다운로드 응답은 nosniff·sandbox CSP·no-store·inline…" PASS |
| SR-D-10 | Info | `apps/server/src/modules/push/sender.ts:20-28`, `apps/server/src/modules/push/service.ts:58-68` | web-push 전송 타임아웃(10초)은 소켓 유휴 기준이고, 응답 본문 크기·전체 소요 시간·대기열 길이 상한이 없습니다 | 허용목록 호스트(FCM·Apple·Mozilla)만 상대하므로 악용 가능성은 낮습니다. 상대가 느리면 전역 직렬 `chain`이 지연됩니다 | 필요해지면 AbortSignal 기반 전체 기한과 대기열 상한을 둡니다 | needs_validation(느린 가짜 push service 통합 테스트) |
| SR-D-11 | Info | `docs/08-security/THREAT_MODEL.md:221`, `:232`, 실제 테스트 `apps/server/test/push/push.int.test.ts:50-54`, `packages/shared/src/push.ts:14-16` | THREAT_MODEL이 근거로 인용하는 `push-endpoint-allowlist.int.test.ts`·`attachment-limits.int.test.ts`·`document-limits.int.test.ts`가 저장소에 없습니다. TM-PUSH-03은 `*.push.services.mozilla.com`을 적었지만 코드는 `updates.push.services.mozilla.com` 정확 일치만 허용합니다(코드가 더 엄격) | 추적성 문제이고 통제 자체는 `push.int.test.ts:50-54`가 확인합니다 | THREAT_MODEL 담당 레인에서 테스트 이름·허용목록 문구를 실제와 맞춥니다(이 레인은 THREAT_MODEL 수정 금지) | 문서 대조 |

### D-4. 확인한 통제 (위반 없음)

| 영역 | 통제 | 근거(file:line) |
|---|---|---|
| 봇 토큰 | CSPRNG 32바이트 + `omsb_` 접두사, DB에는 SHA-256 hex만, 형식 불일치는 DB 조회 없이 401 | `bots/token.ts:10-20`, `bots/routes.ts:39`, `:50-53` |
| 봇 토큰 | 발급 상한 2개 `FOR UPDATE` 직렬화, 폐기·비활성 즉시 거부, 폐기 뒤 열린 WS는 sweep(2초)·전달 직전 재확인으로 종료(TRD 5초 이내) | `bots/service.ts:103-109`, `bots/repo.ts:113`, `:127-129`, `:165`, `:176-183`, `bots/ws.ts:22`; `bot-token.int.test.ts` PASS |
| 봇 리스너 | 루프백 바인드, Host 허용목록(`127.0.0.1`·`localhost`+포트, DNS rebinding 차단), Origin·Cookie 동봉 시 400(WS 업그레이드 포함, CSWSH 차단), body 64 KiB | `bots/listener.ts:56-66`, `:79`, `:127-129`; `bot-listener-bind.int.test.ts` PASS |
| B9 분리 | 메인은 `bot` 메타 라우트 등록 불가, 봇 리스너는 `/api/bot/v1/` 밖 등록 불가, 봇 가드 표식 없으면 기동 실패, 봇 앱엔 쿠키·세션 플러그인 없음 | `http/access.ts:107-113`, `:124-125`, `bots/listener.ts:84-113` |
| 봇 가시성 | `COALESCE(루트 seq, seq) > joined_seq` + 활성 멤버십을 이력·답글·snapshot·sync·첨부·쓰기·read-state와 WS 실시간·재생에 모두 적용. 메시지 삭제는 소프트 삭제(`deleted_at`)라 삭제 프레임도 같은 필터를 통과 | `bots/repo.ts:221-228`, `bots/routes.ts:109-115`, `:129-222`, `realtime/hub.ts:230-241`, `:305-310`, `messages/repo.ts:28`; `bot-channel-scope`·`bot-channel-p3fix`·`bot-thread` int PASS |
| TM-BOT-04 | 봇 추가는 워크스페이스 owner·활성 멤버만(403), 채널만(DM 400), 같은 워크스페이스 활성 봇만, 봇은 사람 DM 상대 불가, 봇 라우트에 참여·DM 생성 없음(비공개 채널 개념은 스키마에 없음) | `conversations/service.ts:59-77`, `conversations/repo.ts:52-55`, `:64-65` |
| 봇 로그 | 리스너 로그는 method·route 템플릿·status·request_id만, CLI는 토큰을 stdout에 1회만 | `bots/listener.ts:87-99`, `bots/admin-cli.ts:40`, `:48-50` |
| 첨부 업로드 | 업로드 라우트만 캡슐 범위 원시 파서·10 MiB, 나머지 64 KiB 유지, 빈 본문 400, 초과 413, DB CHECK `byte_size BETWEEN 1 AND 10485760` | `attachments/routes.ts:123-134`, `app.ts:155`, `attachments/service.ts:49-50`, `migrations/0003_attachments.sql:21` |
| 첨부 판정 | 형식은 매직 바이트로만(PNG·JPEG·WebP·mp3), 선언 Content-Type은 일치 여부만(불일치 415), 저장 mime = 판정 결과, DB CHECK로 4종 제한 | `attachments/service.ts:51-59`, `migrations/0003_attachments.sql:20` |
| Range | 단일 범위만 206, `bytes=0-`·접미 `-N`·끝 클램프·`-0` 416·시작≥크기 416(`bytes */size`)·역순·다중·비숫자는 200. 오프바이원·음수 슬라이스 없음 | `attachments/routes.ts:76-111`; `attachments.unit.test.ts`·`attachments.int.test.ts` PASS |
| 첨부 IDOR | `attachment` 메타 가드 → 첨부의 대화로 `assertAccess` 하나(B2), 형식 오류·비멤버·퇴장 멤버 모두 404, ID는 UUID v4, 삭제 메시지의 바이트는 같은 트랜잭션에서 삭제 | `attachments/routes.ts:22-29`, `:136-141`, `attachments/service.ts:56`, `:70-81`, `attachments/repo.ts:115-121`(삭제 시 purge) |
| 첨부 응답 헤더 | `content-type`=판정 mime, `inline`, `no-store`, `nosniff`, 라우트 onSend로 CSP `sandbox; default-src 'none'`(사람·봇 공통), 파일명 필드 없음 | `attachments/routes.ts:39`, `:96-117`, `:162`, `bots/routes.ts:122` |
| 첨부 보존 | 5분 주기 정리: 미결속 1시간 삭제, 보존 기한(오디오 30일·이미지 90일)·삭제 메시지는 바이트 삭제 | `attachments/service.ts:82-104`, `attachments/repo.ts`(retain) |
| 웹 첨부 렌더 | `dangerouslySetInnerHTML`·`createObjectURL` 0건, `src`는 `/api/attachments/${encodeURIComponent(id)}`, `alt`는 고정 문구 | `apps/web/src/features/conversation/attachments/attachment-url.ts:5` |
| 푸시 endpoint | https만, 포트·userinfo 금지, 정확 일치 호스트 + `.push.apple.com` 접미사(접미사 자체 불가). 후행 점·IP 리터럴·`evilfcm.googleapis.com`류 불일치 | `packages/shared/src/push.ts:14-33`, `push/service.ts:139`; `push.int.test.ts:50-54` PASS |
| 푸시 VAPID | 키 파일·subject 검증, 미설정·오류면 push만 비활성(구독·공개키 404, 전송 0), 키·경로 로그 없음, keygen `wx`·0600 | `push/config.ts:23-73`, `push/routes.ts:26-38`, `bin/vapid-keygen.ts:18-25` |
| 푸시 outbound | web-push `https.request` 직접 호출(리다이렉트 미추종), 404/410이면 행 삭제, 로그는 결과 코드·상태 코드만 | `push/sender.ts:23-35`, `push/service.ts:72-92` |
| TR-SEC-15 | payload는 strict 스키마(식별자·`from_bot`만), 전송 전 parse, SW 표시 문구 고정 | `packages/shared/src/push.ts:63-73`, `push/service.ts:111-118`, `apps/web/src/features/pwa/push-notify.ts:16-43`, `:79-88` |
| 푸시 수신자 | 전송 대상 쿼리가 활성 사람·살아 있는 세션·현재 VAPID 키·활성 멤버십·미읽음을 함께 요구 | `push/repo.ts:60-70` |
| SW 캐시 | 비GET·타 출처·`/api`·`/api/**`·WS 업그레이드는 respondWith 없이 우회, 런타임 캐시 없음(precache 셸만), precache 목록도 `/api`·`//` 제외, 이전 셸 캐시 정리 | `apps/web/src/features/pwa/sw-routing.ts:44-68`, `:100-138` |
| 알림 탭 URL | `data.url`은 SW가 UUID 검증 값으로 만든 `/c/{id}` 경로이고, 클릭 시 같은 출처가 아니면 `/` | `apps/web/src/features/pwa/push-notify.ts:24-34`, `:70-76`, `:123-132` |

### D-5. needs_validation

1. SR-D-01: 인증 없는 10 MiB 업로드가 실제로 본문 수신 완료 뒤 401인지(메인·봇 각각).
2. SR-D-03: width `0xFFFFFFFF` PNG·과대 Xing 프레임 수 mp3 업로드가 500인지.
3. SR-D-10: 응답이 느린 push service에서 전역 전송 chain 정체 정도.
4. TM-ATT-03 「★사람 동시 업로드 2건」의 구현 위치(서버·웹 코드에서 찾지 못함).

### D-6. 델타 결론

Critical·High 발견 없음. Medium 1건(SR-D-01)은 가정(tailnet 전용·루프백)에 기댄 가용성 문제라 G1 차단 요소가 아니며, 수정 레인을 권고합니다. 위 가정이 바뀌면(공개 노출) SR-D-01을 다시 판정해야 합니다.

델타 결론: Critical 0 · High 0


## 부록 — 델타 리뷰 2 — ca5a45a (5eda7e7 이후)

> 기준 커밋: `main ca5a45a`(worktree `g1-secreview-d2`). 작성일 2026-12-06. 읽기 전용 리뷰라 코드는 바꾸지 않았습니다. 위 본문(기준 `3e83e47`)과 이전 부록(기준 `5eda7e7`)은 수정하지 않았습니다.
> 목적: G1 조건 ④(DEV_DESIGN 5절 P1 MVP 행 「Security 리뷰 미해결 Critical·High 0건」)를 현재 main 기준으로 다시 닫습니다. 이전 부록 뒤 `git log --no-merges 5eda7e7..ca5a45a -- apps/server/src apps/web/src`의 실행 코드 변경(서버·shared 80파일, 웹 포함 198파일)을 다룹니다.
> 참고 출처: 일반 관념, OWASP ASVS(공개 표준).

### D2-1. 범위

| 영역 | 대상 |
|---|---|
| A. 대화·메시지 | 채널 소프트 삭제(FR-CONV-06, 0008), 리액션(FR-MSG-11, 0011), 저장(FR-MSG-12, 0012), 스레드 알림 끄기(FR-MSG-15, 0013, `PUT/DELETE /api/threads/:root/mute`), 메시지 미리보기 라우트와 평문화(`messages/preview.ts`), sync 변경, realtime hub 수신자 |
| B. 첨부 | 문서 첨부(W-26: ZIP/OLE 판정기, 매크로 표지, 파일명 정규화·`Content-Disposition`, 25 MiB body, 사람 동시 업로드 자리), 텍스트 계열(0010), 사람 다운로드 `application/octet-stream`, 표시 순서(0007), 봇 업로드 인증 순서(SR-D-01 수정분), 미결속 읽기(SR-D-04 수정분) |
| C. 푸시·메트릭·세션 | 푸시 수신자 확대(봇 답글·채널 최상위 봇 게시·결정 요청·스레드 뮤트 필터), payload(TR-SEC-15), 삭제 경쟁, FCM 대체 호스트 허용, `POST /api/metrics`와 서버 기록기·풀 상한, 기기 세션 라벨·원격 로그아웃(W-29, FR-AUTH-04) |
| D. 음성 입력 | `POST /api/stt`(FR-MSG-13) → ffmpeg·whisper.cpp 하위 프로세스: 인자 주입, 임시 파일, 크기·시간 상한, 동시 실행, 기능별 리뷰 지적의 해소와 #123·#125 회귀 |
| 웹 | 위 기능의 렌더 경로(리액션 이모지·미리보기·파일명·저장 링크), SW 캐시 경계, 브라우저 저장소(B7) |
| 범위 밖 | `integrations/hermes-plugin/**`(별도 레인), 운영 배포 설정(Serve·OS 알림 설정), 델타 이전부터 있던 코드의 개선(아래 D2-6 별건 메모만) |

### D2-2. 방법

- 소스 정적 분석이 기본입니다. 읽기 전용 서브에이전트 4개(A / B / C / D)가 병렬로 조사했고, 메인이 채택한 모든 발견과 아래 통제 표의 file:line을 `ca5a45a`에서 직접 다시 출력해 확인했습니다.
- 웹 렌더 경로는 메인이 직접 확인했습니다: `apps/web/src`의 `dangerouslySetInnerHTML`·`innerHTML`·`insertAdjacentHTML`·`eval` 0건(주석 1건 제외), 브라우저 저장소 사용은 B7 예외 3파일뿐, `sw.ts` 델타는 미리보기 조회기 주입 5줄뿐입니다.
- 기존 통합 테스트만 테스트 DB(`.env.test`, 임의 포트)에서 개별 파일로 실행했습니다: 18 파일·72 테스트 PASS, EXIT 0 — `attachments/{unbound-read,document-limits,opaque-download,document-headers,bot-upload-early,media-range}`, `conversations/{channel-delete,access-matrix}`, `messages/{preview,reactions-isolation,saved-isolation,saved-security,thread-mute-isolation}`, `auth/sessions-remote-logout`, `ops/client-metrics`, `push/{push-channel-root,thread-mute-push}`, `stt/stt`(모두 `*.int.test.ts`).
- 새 공격 코드·독립 실행형 PoC는 만들지 않았습니다. 재현이 필요한 가설은 `needs_validation`으로 남겼습니다. 운영 서버·운영 DB·운영 `.env`에는 접근하지 않았습니다.
- 심각도 기준은 위 본문·이전 부록과 같습니다. 노출 가정: 메인 리스너는 tailnet 전용 Serve, 사용자는 owner 1인과 초대 멤버, 봇 리스너는 `127.0.0.1` 루프백. 이 가정에 기대는 판정은 표의 「영향」 열에 적었습니다.

### D2-3. 발견 표

| ID | 심각도 | 위치 | 근거 | 영향 | 권고 | 검증 방법 |
|---|---|---|---|---|---|---|
| SR-D2-01 | Low | `apps/server/src/modules/attachments/routes.ts:239`, 대조 `apps/server/src/modules/bots/routes.ts:142-146` | 사람 업로드는 인증·동시 자리를 onRequest(`concurrentUploadGuard`, `routes.ts:197-215`)에서 본문 전에 판정하지만, 대화 `write` 판정(`conversationRefGuard(..., 'query', 'write')`)은 preHandler라 본문(최대 25 MiB) 수신 **뒤**에 돕니다. 봇 경로는 `admit`(onRequest)에서 토큰 → 대화 접근 → 상한을 본문 전에 판정합니다 | 인증된 사용자가 접근권 없는 `conversation_id`로 업로드하면 25 MiB를 버퍼링시킨 뒤 404를 받습니다. 사용자당 동시 2건(`routes.ts:211-213`)이라 순간 메모리는 사용자당 약 50 MiB로 묶입니다. 기밀성·무결성 영향 없음. 가정: 인증 주체는 tailnet 기기의 초대 멤버 | 사람 업로드도 onRequest에서 `assertAccess(write)`를 먼저 판정합니다(쿼리 `conversation_id` 해석 후 봇 `admit`과 같은 순서). preHandler 재판정은 유지합니다 | **해소(#139, 48cee4d)**: `earlyConversationWriteGuard`(onRequest)가 본문 전 대화 write 판정, preHandler 재판정 유지. 근거 테스트 `human-upload-early.int.test.ts` |
| SR-D2-02 | Low | `apps/server/src/modules/push/repo.ts:148-150`(`isLive`), `apps/server/src/modules/push/service.ts:151-157`, 대상 조회 `push/repo.ts:75-89` | 수신 대상은 `targets()` 한 번의 조회 시점에 활성 사용자·살아 있는 세션·활성 멤버십·삭제 안 된 대화를 요구합니다. 그 뒤 대상별 순차 전송 직전 재확인(`isLive`)은 `messages.deleted_at`만 봅니다 | 조회와 전송 사이(직렬 전송이라 대상 수·상대 응답 시간만큼)에 수신자가 나가거나, 채널이 삭제되거나, 세션이 폐기되면 그 기기로 알림이 1건 더 갈 수 있습니다. payload는 UUID 식별자와 `from_bot`뿐(`packages/shared/src/push.ts:63-76` strict)이고, 본문 미리보기는 SW가 `/api/messages/{id}/preview`(`messages/routes.ts:284`, `assertAccess`)로 다시 받아 실패 시 고정 문구라 본문은 새지 않습니다 | `isLive`를 대화 `deleted_at IS NULL`과 수신자 활성 멤버십·세션까지 확인하는 대상별 재확인으로 넓히거나, 현재 동작을 TM-PUSH 행에 수용으로 적습니다 | **해소(#140, 59a61d6)**: `isLive`가 대상별 전송 직전에 메시지·대화 삭제, 수신자 활성 계정·멤버십, 세션 폐기·만료를 재확인. 근거 테스트 `push-recheck.int.test.ts`·`recheck-race.unit.test.ts` |
| SR-D2-03 | Info | `apps/server/src/modules/stt/runner.ts:43`, `:83-85` | `spawn(bin, [...args], { shell: false, ... })`에 `detached`가 없고, 기한 초과 시 `child.kill('SIGKILL')`로 직계 자식만 죽입니다 | ffmpeg·whisper-cli가 손자 프로세스를 만들면 기한 뒤에도 남을 수 있습니다. 두 바이너리는 현재 fork하지 않아 전제는 바이너리 결함·변조뿐입니다. 응답은 기한에 끝납니다(`runner.ts:88-96`) | `detached: true`로 띄우고 `process.kill(-pid, 'SIGKILL')`로 그룹을 종료합니다 | 확인됨(소스). 단위 테스트: 손자를 만드는 가짜 바이너리로 기한 뒤 그룹 0 |
| SR-D2-04 | Info | `apps/server/src/modules/bots/routes.ts:142-154`, `apps/server/src/app.ts`·`apps/server/src/modules/bots/listener.ts`(`requestTimeout` 지정 없음) | 봇 업로드는 건수 10/분·바이트 100 MiB/일 상한은 있으나 동시 진행 상한이 없습니다. 길이 미상(chunked)은 `settle`에서 수신 뒤 바이트를 정산합니다 | 느린 본문으로 요청을 오래 열어 두면 분당 10건 × 요청 수명 × 최대 25 MiB까지 버퍼가 쌓일 수 있습니다. 토큰은 owner 소유이고 리스너는 루프백이라 영향은 자기 서버 부하로 한정됩니다 | 봇 토큰별 동시 업로드 자리(사람 `concurrentUploadGuard` 구조 재사용) 또는 업로드 라우트 요청 수명 상한을 둡니다 | needs_validation(Node·Fastify 기본 요청 타임아웃 값과 느린 본문 동작은 실행하지 않음) |
| SR-D2-05 | Info | `apps/server/src/modules/attachments/doc-sniff.ts:74-76`, `:86` | OOXML 매크로 표지(`has_macros`)는 중앙 디렉터리 파트 이름이 `vbaproject.bin`으로 끝나거나 `xl/macrosheets/`로 시작하는지로만 정합니다. 관계(`_rels`)는 읽지 않습니다(서버 XML 파싱 0 불변식) | 파트 이름을 바꾼 매크로 문서가 `has_macros=false`로 저장될 수 있습니다. 표지는 UI 경고용 보조이고 다운로드는 `attachment`·octet-stream이라 서버 실행 경로는 없습니다. TM-ATT-07이 목록 기반 감지와 기기 설정 의존을 수용으로 기록했습니다 | 현행 유지. 「표지는 보조이며 부재 증명이 아님」을 TM-ATT-07 잔여에 명시합니다(THREAT_MODEL 담당 레인) | needs_validation(이름을 바꾼 매크로 파트를 Office가 로드하는지는 기기 확인 필요) |
| SR-D2-06 | Info | `apps/server/src/modules/messages/service.ts:111-114`, 대조 `apps/server/src/modules/messages/saved-service.ts:47-49` | 리액션 쓰기 상한(`takeReaction`)은 저장소의 삭제 메시지 판정(`lockReactable`, `messages/repo.ts:325-335`) 전에 버킷을 소비합니다. 저장·뮤트는 같은 비대칭(CWE-203)을 막으려고 404에서 소비하지 않습니다 | 활성 멤버가 삭제 메시지와 없는 UUID를 버킷 소비로 구별할 수 있으나, 멤버는 이력에서 삭제 표시를 이미 봅니다. 새 정보 노출 없음(일관성 문제) | 상한 검사를 저장소 판정 뒤로 옮기거나 `not_found`이면 소비를 되돌립니다 | 확인됨(소스). 통합 테스트: `saved-security.int.test.ts`의 존재 은폐 순서 케이스를 리액션에도 추가 |
| SR-D2-07 | Info | `apps/server/src/modules/realtime/hub.ts:276-281`, `:341-350`, 대조 `:284-293` | `conversation.deleted`·`membership.changed` 프레임은 `sessionAlive` 재확인 없이 보냅니다. `saved.changed`는 재확인합니다 | 세션 폐기 뒤 sweep이 연결을 닫기 전 짧은 구간에 대화 ID만 든 프레임이 갈 수 있습니다. 본문 없음 | 두 경로도 `enqueue` 안에서 `sessionAlive(conn)`을 확인합니다(선택) | 확인됨(소스) |
| SR-D2-08 | Info | `apps/server/src/modules/attachments/filename.ts:20` | 제거 대상은 C0·DEL·C1·양방향 제어 문자입니다. U+200B(제로폭)·U+FEFF·U+2028/2029는 남습니다 | 표시 혼동 수준입니다. 응답 헤더는 ASCII 대체 + RFC 5987 인코딩이라 헤더 주입은 없고(`document-headers.int.test.ts` PASS), 웹은 React 텍스트 노드로 렌더합니다 | 필요하면 제로폭·줄/문단 구분자를 제거 집합에 추가합니다 | 확인됨(소스). 단위 테스트: `filename-normalize.unit.test.ts`에 해당 문자 케이스 |
| SR-D2-09 | Info | `apps/server/src/modules/attachments/routes.ts:138`, `apps/server/src/modules/attachments/repo.ts:217` | 다운로드는 Range 요청이어도 첨부 바이트 전체를 메모리로 읽은 뒤 자릅니다. 다운로드 동시성 상한은 없습니다. 이번 델타로 단건 최대가 10 → 25 MiB가 됐습니다 | 인증된 멤버가 큰 문서를 병렬로 받으면 메모리 압박(가용성). 가정: 초대 멤버 소수 | 필요해지면 다운로드 동시성 상한이나 범위 읽기(`substring`)를 둡니다 | 확인됨(소스) |
| SR-D2-10 | Info | `apps/server/src/modules/messages/routes.ts:284`, `apps/server/src/modules/messages/service.ts:160-163` | 미리보기 라우트는 `message` 메타·`read`(`assertAccess`)·`no-store`이고 사용자별 호출 상한은 없습니다. 삭제 메시지는 404가 아니라 `{text:null}`입니다 | 삭제 메시지 `null`은 TRD §3(`docs/03-trd/TRD.md:109`)이 정한 의도된 동작이고 대상은 현재 활성 멤버뿐입니다. 호출마다 DB 조회 1건과 최대 2000 code point 평문화라 부하 영향은 낮습니다 | 현행 유지. 부하가 문제되면 사용자별 상한을 둡니다 | 확인됨(소스), `preview.int.test.ts` PASS |

### D2-4. 이전 부록 SR-D-01–SR-D-11 현재 상태

| ID | 이전 심각도 | 현재 상태 | 근거(ca5a45a) | 비고 |
|---|---|---|---|---|
| SR-D-01 | Medium | 해소 | 사람: `attachments/routes.ts:197-215`(onRequest 세션 확인·자리), `:239`. 봇: `bots/routes.ts:142-154`(onRequest `admit`: 토큰 → 접근 → 상한), `:194` | `bot-upload-early.int.test.ts` PASS(25 MiB 헤더만으로 401·429 선행). 사람 경로는 인증은 본문 전, 대화 접근은 본문 뒤(SR-D2-01) |
| SR-D-02 | Low | 해소(#139, 48cee4d) | `attachments/upload-limits.ts`(`HUMAN_UPLOADS_PER_MINUTE` 30, `HUMAN_UPLOAD_BYTES_PER_DAY` 500 MiB, `HUMAN_UNBOUND_MAX_COUNT` 20, `HUMAN_UNBOUND_MAX_BYTES` 200 MiB), `shared/attachments.ts` `ATTACHMENT_HUMAN_CONCURRENT_UPLOADS` 2, `attachments/routes.ts` `humanUploadGuards` | `human-upload-limits.int.test.ts`·`human-upload-limit.unit.test.ts`. 상한은 메모리·단일 프로세스(재시작 시 초기화), 일 바이트는 선언 길이로 본문 전 기록·환불 없음(Content-Length 필수, 없으면 411) |
| SR-D-03 | Low | 해소 | `attachments/service.ts:84-86`(`fitsColumn`), `:119`(범위 밖 415) | `media-range.int.test.ts` PASS |
| SR-D-04 | Low | 해소 | `attachments/service.ts:162-168`(미결속은 업로더만, 그 외 404) | `unbound-read.int.test.ts` PASS |
| SR-D-05 | Low | 해소(#140, 59a61d6) | `push/repo.ts` `PUSH_SUBSCRIPTIONS_PER_USER`(5), 세션당 1행, 초과분 오래된 순 삭제 | `subscription-limits.int.test.ts`·`subscription-race.int.test.ts`·`subscription-revoke-race.int.test.ts`. 6번째 기기 등록 시 가장 오래된 구독이 조용히 끊김(앱을 열면 재등록) |
| SR-D-06 | Low | 해소(#140, 59a61d6) | `apps/server/bin/lib/reset-password.ts`·`members/repo.ts` 트랜잭션 안 `push_subscriptions` 삭제(잠금 순서 사용자 행 → 구독 행) | `reset-password.int.test.ts`·`deactivate-push.int.test.ts` |
| SR-D-07 | Low | 부분 해소(#141, 396545a) | `bots/ws.ts` `BOT_WS_MAX_CONNECTIONS` 3·`BOT_WS_BUSY_CLOSE` 1013, `bots/repo.ts` `LAST_USED_RESOLUTION_MS` 60,000·`touchLiveToken` | WS 토큰당 3·1013, `last_used_at` 분 단위, 폐기 경합 재평가는 해소. **읽기 상한은 없음**(루프백·owner 토큰이라 자기 서버 부하 한정) — 어댑터 429 처리(Retry-After 존중·429에서 cursor 미전진) 후 재도입은 후속 |
| SR-D-08 | Info | 유지 | 토큰 해시 동등 비교 | 조치 불필요 |
| SR-D-09 | Info | 유지(범위 축소) | 미디어는 기존 판정·`inline`. 문서·텍스트는 사람 경로 `application/octet-stream`+`attachment`(`attachments/routes.ts:140-146`) | `opaque-download.int.test.ts`·`document-headers.int.test.ts` PASS |
| SR-D-10 | Info | 잔여 | `push/sender.ts` 델타 변경 없음 | 수신자 확대로 직렬 전송 대상이 늘었습니다 |
| SR-D-11 | Info | 부분 해소 | `apps/server/test/attachments/document-limits.int.test.ts` 신설. `attachment-limits.int.test.ts`·`push-endpoint-allowlist.int.test.ts`는 여전히 없음(`THREAT_MODEL.md:229`, `:241`) | TM-PUSH-03 허용목록 문구에 FCM 대체 호스트(`jmt<n>.google.com`, `shared/push.ts:21`)가 없습니다. THREAT_MODEL 담당 레인에서 맞춥니다 |

### D2-5. 확인한 통제 (위반 없음)

| 영역 | 통제 | 근거(file:line) |
|---|---|---|
| 새 라우트 접근 메타 | 리액션 PUT/DELETE·미리보기·저장 쓰기·뮤트 쓰기는 `message` 메타 + `assertAccess` 경유 가드, 목록(`/api/saved`·`/api/saved/ids`·`/api/threads/muted`)은 `account`로 본인만, 채널 삭제는 `conversation` 메타 `guarded('delete')`, STT·메트릭·세션 폐기는 `account` | `messages/routes.ts:284`, `:289-290`, `messages/saved-routes.ts:55-62`, `messages/thread-mute-routes.ts:31-37`, `conversations/routes.ts:154`, `stt/routes.ts:55`, `:129`, `ops/client-metrics.ts:104-106`, `auth/routes.ts:75`; `access-matrix.int.test.ts` PASS |
| 삭제 채널 = 없는 대화 | 접근 판정 SQL이 `c.deleted_at IS NULL`, 리액션·저장·뮤트 저장 트랜잭션이 메시지 `FOR NO KEY UPDATE` → 대화 `deleted_at IS NULL FOR SHARE` → 활성 멤버를 다시 확인(그 밖 404) | `conversations/repo.ts:45-55`, `messages/repo.ts:325-335`; `channel-delete.int.test.ts`·`thread-mute-isolation.int.test.ts` PASS |
| 존재 은폐 | 저장 쓰기는 404에서 상한 버킷을 소비하지 않음(소비 비대칭 오라클 0), 세션 폐기는 남의 세션·없는 세션이 같은 404 | `messages/saved-service.ts:47-50`, `auth/repo.ts:116-119`; `saved-security.int.test.ts`·`sessions-remote-logout.int.test.ts` PASS |
| 실시간 수신자 | `saved.changed`는 본인 연결에만 `sessionAlive` 확인 뒤, `conversation.deleted`는 삭제 시점 멤버에게 ID만, 삭제 뒤 구독 종료 | `realtime/hub.ts:284-293`, `:341-350` |
| 푸시 수신자 | 활성 사람·살아 있는 세션·활성 멤버십·삭제 안 된 대화·삭제 안 된 메시지·현재 VAPID 키·미읽음·스레드 뮤트(멘션·결정 요청 예외)를 한 조회에서 요구. 봇 게시 확대도 같은 조회 | `push/repo.ts:75-89`; `push-channel-root.int.test.ts`·`thread-mute-push.int.test.ts` PASS |
| TR-SEC-15 | payload는 strict 스키마(UUID 식별자·`from_bot`). 잠금 화면 본문은 SW가 같은 출처 세션으로 미리보기 라우트에서 받아 실패 시 고정 문구(TM-PUSH-01 수용, TRD §6-2) | `packages/shared/src/push.ts:63-76`, `apps/web/src/features/pwa/push-notify.ts:140-158`(`credentials: 'same-origin'`, `cache: 'no-store'`, 타임아웃), `docs/08-security/THREAT_MODEL.md:239` |
| 메트릭 | 인증 필수, 사용자별 분당 300·창당 새 키 64·추적 사용자 256, 서버 버퍼 클라이언트 키 256, 쓰기 5초 상한. 위조·카나리아 레코드 0행 | `ops/client-metrics.ts:21-30`, `:104-106`, `ops/metrics.ts`(`METRIC_MAX_CLIENT_KEYS`·`METRIC_WRITE_TIMEOUT_MS`); `client-metrics.int.test.ts` PASS |
| 세션 폐기 | 소유자 조회(`id`+`user_id`), 폐기와 같은 SQL에서 그 세션의 push 구독 삭제 | `auth/repo.ts:100-106`, `:116-119` |
| 첨부 판정 | 미디어 판정값 int4 범위 밖 415, 미결속은 업로더만, 문서·텍스트는 사람 경로 octet-stream·`attachment`·`nosniff`·`no-store` | `attachments/service.ts:84-86`, `:119`, `:162-168`, `attachments/routes.ts:140-146`; `media-range`·`unbound-read`·`opaque-download`·`document-headers`·`document-limits` int PASS |
| STT 하위 프로세스 | 셸 없는 `spawn`·인자 배열(사용자 값 없음, 경로는 `mkdtemp` 고정 이름), ffmpeg `-protocol_whitelist file`·`-codec_whitelist`·mov `-enable_drefs 0`·`-f` 고정·`-t` 상한, stdout 64 KiB 상한·stderr 폐기, 형식은 Content-Type과 매직 바이트 둘 다 일치, 게이트는 대기 중 abort 시 release 없음 | `stt/runner.ts:43-53`, `stt/args.ts:16-44`, `stt/sniff.ts:59-68`, `stt/gate.ts:35-44`; `stt.int.test.ts` PASS |
| 웹 렌더·저장소 | 메시지 본문은 React 요소·텍스트 노드만(`dangerouslySetInnerHTML` 0), 저장 링크는 `encodeURIComponent`·`URLSearchParams`로 조립, 문서 「받기」는 `<a download>`(파일명은 서버 헤더), 브라우저 저장소는 B7 예외 3파일뿐, SW 캐시 경계 델타 없음 | `apps/web/src/features/conversation/MessageBody.tsx:9`, `apps/web/src/features/saved/SavedItem.tsx:7-11`, `apps/web/src/features/conversation/attachments/DocumentAttachment.tsx:93-96`, `apps/web/src/features/pwa/sw.ts:51-54` |

### D2-6. needs_validation·별건 메모

1. SR-D2-04: 봇 업로드 느린 본문의 실제 요청 수명(Node·Fastify 기본 타임아웃).
2. SR-D2-05: 이름을 바꾼 OOXML 매크로 파트를 기기 Office가 로드하는지.
3. 실제 ffmpeg 바이너리에서 `-protocol_whitelist file`·`-codec_whitelist` 효과는 재실측하지 않았습니다(인자 구성만 확인).
4. 음성 입력·텍스트 계열 기능별 보안 리뷰의 원 보고서(`SEC-REPORT.md`)는 작업 worktree가 정리돼 남아 있지 않습니다. 음성 입력은 수정 지시 브리프(`voice-input-fix4`)의 F1·F3·F4·F5·F7과 현재 코드를 대조해 모두 반영을 확인했고(F6 바이너리 무결성은 운영 메모), 텍스트 계열은 브리프 질문을 코드로 직접 확인했습니다(TM-ATT-12 통제 일치).
5. 별건 메모(델타 이전 코드, 지적 수 제외): push 구독 upsert가 `ON CONFLICT (endpoint)`에서 `user_id`·`session_id`를 덮어쓰던 endpoint 소유 이전은 **해소**(#140, 59a61d6): 다른 사용자 소유 endpoint는 기존 행을 지우고 새 소유자의 새 구독 ID로 만듭니다(ID 비승계, `push/repo.ts` `upsert`, `subscription-limits.int.test.ts`).

### D2-7. 델타 2 결론

Critical·High 발견 없음. 새 발견은 Low 2건(SR-D2-01 사람 업로드 대화 판정이 본문 뒤, SR-D2-02 푸시 전송 직전 재확인 범위)과 Info 8건이며, 모두 가정(tailnet 전용·초대 멤버·루프백 봇)에 기댄 가용성 또는 일관성 문제라 G1 차단 요소가 아닙니다. 이전 부록의 Medium SR-D-01은 해소됐고, SR-D-03·SR-D-04도 해소됐습니다. Low 수정(#139–#141, 2026-12-06)으로 SR-D2-01·SR-D2-02·SR-D-02·SR-D-05·SR-D-06은 해소, SR-D-07은 부분 해소(읽기 상한만 후속)입니다. 노출 가정이 바뀌면(공개 노출) SR-D2-01·SR-D-02·SR-D-05를 다시 판정해야 합니다.

델타 2 결론: Critical 0 · High 0

### 후속(Low 이하, #139–#141 이후)

1. 어댑터 429 처리 + 봇 읽기 상한 재도입(SR-D-07 잔여): 어댑터(`integrations/hermes-plugin/**`)가 읽기 429의 `Retry-After`를 따르고 429에서 부정 캐시·dedupe·sync cursor 전진을 하지 않게 한 뒤 서버 읽기 상한을 다시 둔다(snapshot 410 복구 경로 포함 설계).
2. 사람 업로드가 본문 전에 404·429로 거절될 때 연결을 닫지 않아 남은 본문을 계속 수신합니다(저장 없음, 동시 2건 상한 안, 우선순위 P3).
3. 미결속 상한 429에는 `retry-after`가 없고 「메시지를 보내 결속하면 풀린다」는 전용 문구·오류 코드도 없습니다(웹은 일반 실패 표시, P3).
4. `ctl`(`scripts/ctl.mjs`)이 `PUSH_VAPID_*`·`BOT_PORT`를 서버에 넘기지 않아 검증 하네스에서 push·봇 리스너 경로를 직접 구동하지 못합니다(하네스 개선).
