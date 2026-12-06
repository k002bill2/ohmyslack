# QA-FR-OPS-09 — 문서 첨부 iPhone 홈 화면 앱 저장·열기 실기 (DEV_DESIGN 6-6 FR-OPS-09, W-28)

> 정본: UI_STATES §2-13(`docs/07-ui-spec/UI_STATES.md`, 「받기 후」·「받기 · 만료 사전 확인」 행), TRD §6-1-1 (6). 자동 증거: `apps/server/test/attachments/documents.int.test.ts`(지정)·`document-headers.int.test.ts`·`opaque-download.int.test.ts`, 컴포넌트 `apps/web/test/conversation/attachments/document-attachment.test.tsx`. jsdom·통합 테스트는 iOS 홈 화면 앱(standalone)의 다운로드 처리·창 전환을 재현하지 못하므로 이 실기 항목을 따로 둡니다.
> 실행하지 않은 칸을 `PASS`로 적지 않습니다(DEV_DESIGN 8절 8). 증거에 tailnet 호스트명·IP를 남기지 않습니다(`<tailnet-host>`). 문서 본문·파일명은 증거에 남기지 않습니다.

| 필드 | 값 |
|---|---|
| 실행자 | 영환님(iPhone 실기 조작) · Jarvis(운영 서버 로그 확인·기록) |
| 일시(KST) | 2026-12-06 |
| 기기·OS·브라우저(버전) | iPhone 홈 화면 웹 앱 「메신저」(사용자 기기, iOS 버전 미기록) |
| 접속 경로 | 운영 tailnet Serve HTTPS(`https://<tailnet-host>`, 운영 `638c026`) |
| 절차 | 아래 "체크리스트". 범위: PDF 1종으로 받기 → 다운로드 시트 → 열기 → 앱 복귀(2026-12-06 범위 결정) |
| 기대 결과 | 「받기」가 앱 창을 PDF 뷰어로 바꾸지 않고 iOS 다운로드 시트로 열리며, 시트에서 문서를 열 수 있고, 닫으면 원래 대화로 돌아온다(초안 손실 0) |
| 실제 결과 | ①②③④ OK. 텍스트 계열·Office 문서·만료 행은 실기 미실행(자동 테스트 근거만) |
| 판정 | `PASS` |
| 증거 경로 | 영환님 실기 화면 캡처(대화 첨부, 비추적) · 운영 서버 로그 `HEAD`·`GET /api/attachments/:id` 200(본문·파일명 없음) |

## 배경

2026-11-14 실기 r3에서 PDF 「받기」가 홈 화면 앱 창 전체를 PDF 뷰어로 바꾸고 닫을 방법이 없어 강제 종료·초안 소실이 났습니다(FAIL). 수정: 사람 다운로드 라우트가 문서·텍스트를 `application/octet-stream` + `Content-Disposition: attachment`로 보내 iOS 다운로드 시트로 받게 함(TRD §6-1-1 (6)). 이 문서는 수정이 운영에 반영된 뒤의 재검증 기록입니다.

## 체크리스트 (§2-13)

| # | 절차 | 기대 |
|---|---|---|
| ① | DM에 PDF를 첨부해 보낸 뒤 카드의 「받기」를 누른다 | 서버에 `HEAD`(만료 사전 확인) 뒤 `GET`, 둘 다 200 |
| ② | 화면 확인 | 앱 창이 뷰어로 바뀌지 않고 iOS 다운로드 시트(파일명·「데이터 · 크기」, 「'미리보기'에서 열기」·「기타…」, 좌상단 닫기)가 뜬다 |
| ③ | 「'미리보기'에서 열기」 | PDF 내용이 보인다 |
| ④ | 메신저로 돌아와 시트 좌상단 닫기(X) | 원래 대화 화면으로 돌아오고 작성 중이던 초안이 남아 있다 |

## 결과 기록 (칸마다 `OK` / `NG(현상)` / 미실행)

| # | iPhone 홈 화면 웹 앱 |
|---|---|
| ① | OK — 운영 로그 `HEAD /api/attachments/:id` 200 → `GET` 200 |
| ② | OK — 다운로드 시트 표시(「데이터 - 186KB」, 「'미리보기'에서 열기」·「기타…」, 좌상단 X). 창 고립 없음 |
| ③ | OK — 영환님 확인 |
| ④ | OK — 영환님 확인(대화 화면 복귀) |

판정 기준(2026-12-06 범위 결정): 위 4칸이 모두 `OK`이면 `PASS`. 하나라도 `NG`이면 판정 `FAIL`과 현상을 적습니다.

참고(한계): 시트에 형식이 「데이터」로 보이는 것은 서버가 의도적으로 `application/octet-stream`을 보내기 때문입니다(앱 안 바로 미리보기는 범위 밖). 텍스트 계열(`.txt`·`.md` 등)·Office 문서·만료 행 실기는 하지 않았고, 서버 헤더는 `opaque-download.int.test.ts`·`document-headers.int.test.ts`, 만료 처리는 `document-attachment.test.tsx`가 근거입니다.
