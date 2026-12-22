# ADR-009 앱 이름 「ohmyslack」 채택과 로고(날개 달린 말풍선)

- 상태: **채택** (2026-12-21 영환님 결정 보드 2번)
- 관련: `CLEANROOM.md` §1·§4-3 · `docs/05-design-ref/DESIGN_REFERENCE.md` §2-2·§2-3-5·§9-1·§9-3·§14-5 · `docs/07-ui-spec/ASSETS.md` · `docs/07-ui-spec/COPY_GAPS.md` G-17·G-18 · `tools/check-design-tokens.ts`
- 참고 출처: 영환님 Figma 원본, 독자 제작. 다른 메신저 앱의 로고·아이콘을 참고하지 않았다.

## 1. 맥락
- "ohmyslack"은 저장소 내부 코드명이었고, 화면·PWA 이름은 G-17 임시 중립 이름 「메신저」였다. G-18(최종 배포 이름)과 DESIGN_REFERENCE §14-5(앱 심볼)는 미결정이었다.
- 영환님이 Figma에서 직접 만든 로고(날개 달린 말풍선) + 워드마크 「ohmyslack」을 결정 보드 2번에서 채택했다. Designer 캡처 레인(logo-brand-cap)이 적용안을 실렌더로 확인했다(사이드바 머리 높이 0px 변화, 로그인 카드 +30px, maskable 안전영역 통과 — 2026-12-21 당시 배치 기준, 현재는 §2-2 후속 참조).
- 충돌: `check:design-tokens`가 manifest `name`·`short_name`의 "slack" 부분 문자열을 실패시키고(§2-3-5), DESIGN_REFERENCE §9-1이 말풍선 모티프를 배제했다.

## 2. 결정
1. **앱 이름 = 「ohmyslack」.** manifest `name`·`short_name`, `<title>`, `apple-mobile-web-app-title`, 사이드바 앱 이름, 로그인·초대 카드 워드마크(`APP_NAME` 단일 상수).
2. **로고 = 날개 달린 말풍선**(영환님 Figma 원본 그대로, 도형·색 변경 없음). 심볼 SVG 2종: 라이트(`symbol-light.svg`)·다크(`symbol-dark.svg` — teal `#02BDAE` 말풍선 + `#F4F8FA` 날개 + `#022331` 깃 선). 화면은 OS 색 구성표를 따른다(앱 자체 테마 설정 없음 → `<picture>` + `prefers-color-scheme`). PWA 아이콘은 흰 타일 + 라이트 심볼(ASSETS.md §4; 2026-12-21 영환님 지시로 `#10182A` 타일 위 심볼에서 변경). 2026-12-22 영환님 지시로 심볼을 확대했다(any·favicon·apple-touch 폭 78%, maskable scale 1.05; apple-touch 원본은 `apple-touch-source.svg`로 분리). 2026-12-22 후속: Mac 설치 아이콘이 작다는 보고로 maskable도 폭 78%(scale 1.382)로 키워 80% 안전영역을 의도적으로 벗어나고(Android 원형에서 일부 잘림), 아이콘 PNG 파일명을 `-v2`로 바꿨다(ASSETS.md §3·§6).
3. **"slack" 금지 규칙 개정:** 목적은 *제3자 상표·에셋을 복제하지 않는다*이다. manifest 이름 검사는 값이 **정확히** `ohmyslack`일 때만 통과하고, 대소문자·접두·접미 변형이나 다른 "slack" 포함 이름은 계속 실패한다(`OWN_APP_NAME`). "정확히" = 원문(공백 포함) 일치이며, 금지 판정은 NFKC 정규화·서식문자(Cf)·결합표시(Mn) 제거 후 소문자 `includes("slack")`로 한다. `CLEANROOM.md` §5 grep 패턴은 그대로다(이 결정과 무관).
4. **유지하는 금지:** 로고·아이콘은 독자 제작 기하만, Slack 로고·`#` 심볼·다색 바람개비·시그니처 색 조합 사용 금지. 심볼은 단색 말풍선(라이트 검정 · 다크 teal) + 날개(라이트 teal · 다크 흰색)의 2색 구성으로 Slack 로고(`#`·다색)와 구별한다.

## 3. 영향
- 코드: `apps/web/src/ui/copy.ts` `APP_NAME`, `index.html`, `public/manifest.webmanifest`, `features/auth/AuthBrand.tsx`·`auth.css`(워드마크, 카드 +30px), `features/sidebar/icons.tsx` `AppMark`·`features/layout/layout.css` `.app-mark`(타일 배경 제거, 28px 박스 유지), `vite.config.ts` `PUBLIC_SHELL`(심볼 2종 precache).
- 자산: `apps/web/public/icons/*`·`favicon.ico` 교체, 2안 비교용 `alt-source.svg` 삭제(ASSETS.md §3).
- 검사·테스트: `tools/check-design-tokens.ts`(+ `tools/test/check-design-tokens.test.ts` 허용 1·거부 3 사례), `apps/web/test/pwa/manifest.test.ts`, `test/copy/copy-gaps.test.tsx`, `test/auth/*`, `test/sidebar/shell-design.test.tsx`, `test/ui/base-styles.test.tsx`.
- 설치된 PWA는 홈 화면 이름·아이콘 갱신이 늦을 수 있다(브라우저·OS 캐시).
- 공개 배포·도메인 등록·상표 출원은 이 ADR 범위 밖이며 그 전에 별도 검토한다(CLEANROOM §1 ③). 법적 판단이 아니다.

## 4. 기각한 대안
1. **임시 이름 「메신저」 유지:** 영환님 결정(이름·로고 채택)과 다르다.
2. **"slack" 금지 규칙 전면 해제:** 다른 "slack" 포함 이름(오타·변형)이 검사 없이 들어올 수 있다. 정확히 일치 1개만 예외로 둔다.
3. **앱 설정 테마 기준 CSS 전환(두 img + display):** 앱에 사용자 지정 테마 설정이 없고(색 토큰도 `prefers-color-scheme`만), `<picture>`가 이미지 1장만 내려받아 더 단순하다.

## 5. 되돌림
- 커밋 3개(자산 · 이름/워드마크/심볼/검사 · 문서)를 `git revert`하면 「메신저」·두 원호 심볼·"slack" 전면 금지로 돌아간다. DB·서버·마이그레이션 변화는 없다.
