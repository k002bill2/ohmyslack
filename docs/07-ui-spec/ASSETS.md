# 앱 심볼·PWA 아이콘 에셋 (W-04b)

> 정본: DESIGN_REFERENCE §9-1(심볼 원칙)·§9-2(산출물 세트)·§2-2/§2-3(금지·경로 규칙), ADR-009(앱 이름·로고, 2026-12-21), CLEANROOM 4-1.
> manifest·HTML `<link>` 연결은 W-11 범위이며 이 문서는 파일 자체만 다룬다.

## 1. 제작 방식

- **참고 출처: 영환님 Figma 원본(독자 제작).** 2026-12-21 채택(ADR-009). 다른 메신저 앱의 로고·아이콘을 보거나 참고하지 않았다.
- 심볼은 Figma에서 내보낸 `path`(곡선)만으로 된 SVG를 도형·색 변경 없이 쓴다. 정사각 타일·maskable 배치는 Designer 캡처 레인(logo-brand-cap)이 심볼을 `transform`으로 배치한 것이다.
- 배제 모티프(DESIGN_REFERENCE §9-1): `#`·격자·4색 바람개비·모노그램 S — 해당 없음. 말풍선은 영환님 결정으로 허용(단일 teal + 흰 날개).
- PNG·ICO는 macOS `sips`로 SVG에서 래스터화했다(npm 의존성 없음, 2026-12-22 재생성).
  - `sips -s format png <svg> --resampleHeightWidth N N --out <png>`
  - favicon.ico: 32px PNG → `sips -s format ico` (`file` 결과 "MS Windows icon resource - 1 icon, 32x32, 32 bits/pixel").

## 2. 사용 색 (로고 전용 — UI 색 토큰 아님)

| 용도 | 값 | 출처 |
|---|---|---|
| 말풍선 | `#02BDAE` | 영환님 Figma 원본 |
| 날개(다크 심볼) | `#F4F8FA` | 영환님 Figma 원본 |
| 깃 선 | `#022331` | 영환님 Figma 원본 |
| 앱 아이콘 타일 배경 | `#FFFFFF` | 영환님 지시 2026-12-21(앱 아이콘 라이트) |
| any·파비콘 타일 외곽선 | `#E4E7EC` | 밝은 탭 바탕에서 흰 타일 경계 확보(maskable·apple-touch 제외) |
| mono 심볼 | `#000000`(알파만 의미) | — (monochrome 아이콘은 알파 채널만 사용) |

- 라이트 심볼(`symbol-light.svg`)은 Figma 라이트 변형 그대로(외곽선 포함 여러 색) — 값은 파일이 정본이다.
- 그라데이션·그림자 없음. `check:design-tokens`는 `public/icons/*`의 경로만 검사하고 SVG 안 색은 스캔하지 않는다(토큰 추가 0).
- 2026-12-21 영환님 지시로 앱 아이콘 타일을 흰 배경 + 라이트 심볼로 바꿨다. 흰 타일은 밝은 탭 바탕에서 경계가 사라져 any·파비콘에 `#E4E7EC` 외곽선(안쪽 8px 선 폭 16 = 32px 렌더 1px)을 넣었다. 어두운 바탕에서는 흰 타일이 그대로 구분된다.

## 3. 파일 목록

| 파일 (`apps/web/public/` 기준) | 크기(px) | 바이트 | `purpose` / 용도 | sha256 |
|---|---|---|---|---|
| `icons/source.svg` | viewBox 512 | 4154 | any 타일 원본(흰 타일 rx 116 + `#E4E7EC` 외곽선, 라이트 심볼 scale 1.382) | `1c036710eea901421eb12a92ae922c1c9bf8f5a6c4b3b47690db38347311dbe7` |
| `icons/maskable-source.svg` | viewBox 512 | 4101 | maskable 원본(흰 전면, 라이트 심볼 scale 1.382) | `32f89c3c49ff1556a6ca21eb979c495cd7dc8dc682ab9104f609a3fbe76b78b0` |
| `icons/apple-touch-source.svg` | viewBox 512 | 4027 | apple-touch 원본(흰 전면, 외곽선 없음, 라이트 심볼 scale 1.382) | `061dd2f83f0d73e263e1d8f7f7b5a777ab3eb784afa863c1a9ced0fabe492009` |
| `icons/symbol-light.svg` | viewBox 289×271 | 3649 | 로그인·사이드바 심볼(라이트) | `51948faa6e0bf6d8d34fb7e47a3ef9c4095d244d21654fee1dde65fabe4b8405` |
| `icons/symbol-dark.svg` | viewBox 138×128 | 1754 | 로그인·사이드바 심볼(다크, `prefers-color-scheme: dark`) | `605227fb020c4a7fd1e75bdd99eb7b9968c33483bdc0538a208396ae02a36021` |
| `icons/icon-192-v2.png` | 192×192 | 12425 | `any` (모서리 투명) | `70d27b575dc6e34f4687908e00d7900ad84c9f87c2da9763e582c7715e859ab8` |
| `icons/icon-512-v2.png` | 512×512 | 38388 | `any` (모서리 투명) | `323e681c6399f2e57f5c7f216b34d4f72b5ed1e25aa6ce0708cf1fae479ad951` |
| `icons/icon-maskable-512-v2.png` | 512×512 | 30058 | `maskable` (전면 불투명) | `e5157ded2efaf96e805de547def2937ee32173d9395a5738b5a2fdb46dc5d0c3` |
| `icons/icon-mono.svg` | viewBox 512 | 1580 | `monochrome` (투명 배경 단색 실루엣, scale 2.3) | `06e979ebaf05a6cfc48678b893e4c4876abe4b28cc324b7deb574ee88630d55b` |
| `icons/apple-touch-icon.png` | 180×180 | 8811 | apple-touch (apple-touch-source에서, 전면 불투명 — iOS가 라운드 처리) | `5c2e09cc149b73d683f789a41360595a6615b5bb82d48d2762815e99f2f746cc` |
| `icons/favicon.svg` | viewBox 512 | 3982 | `<link rel="icon" type="image/svg+xml">` (source.svg와 같은 도형, 주석만 다름) | `340193e1e144ad756a6864e26bf616e76a892f0e4e7fa463ec53563571f6a52b` |
| `favicon.ico` | 32×32 | 4414 | 브라우저 기본 요청 경로(§2-3-2 예외 1개) | `92210c742bac058cc943273afedc9ac20536953009f7341f187d280c1a180f2a` |

- 2안 비교용 `icons/alt-source.svg`는 2026-12-21 삭제했다(manifest·코드 미사용, 참조는 이 문서와 `vite.config.ts` 주석뿐이었음).
- 크기 증명: `sips -g pixelWidth -g pixelHeight apps/web/public/icons/*.png apps/web/public/favicon.ico` → 180/192/512/512/32 (2026-12-22 재실행).
- **URL 변경 규칙:** 설치 아이콘(manifest `icons`)의 그림을 바꾸면 파일명도 바꾼다(`-v2`, `-v3` …). Chromium `manifest_silent_update_command.h`는 아이콘 **URL 비교**로 갱신 여부를 판단한다. 같은 이름으로 내용만 바꾸면 설치된 앱이 갱신되지 않을 수 있다. URL을 바꿔도 자동 갱신이 보장되지는 않는다: 같은 헤더 주석에 따르면 이미지 차이가 10% 미만이면 조용히 갱신하고, 10% 초과면 보류 업데이트(`PendingUpdateInfo`)로 저장한다. `any` 192/512는 내용이 그대로이고 이름만 바꿨다(#234에서 같은 URL로 그림이 바뀌었기 때문).
- SW precache(`vite.config.ts` `PUBLIC_SHELL`): 래스터·favicon·mono·심볼 2종. 원본 `source.svg`·`maskable-source.svg`·`apple-touch-source.svg`는 제외.

## 4. 심볼 기하 (logo-brand-cap 실측)

- 원본 앱 아이콘 207×203(비정사각, rx 47 = 22.7%). 심볼 bbox x 38.25–167.75, y 40.75–162.0 → 129.5×121.25, 중심 (103, 101.375).
- **any 타일**(`source.svg`·`favicon.svg`): viewBox 512, rx 116(22.7%), 배경 `#FFFFFF` + `#E4E7EC` 안쪽 외곽선(rect x=8 w=496 rx=108 stroke 16), 심볼 = `symbol-light.svg` 도형·색 그대로(`translate(256 256) scale(1.382) translate(-144.5 -135.5)`). 4배 래스터 픽셀 스캔(2026-12-22, 심볼만·알파>8) 렌더 bbox x 56.25–455.75, y 68.5–442.75 → 폭 78.0%·높이 73.1%, 좌우 여백 56.25/56.25, 상하 68.5/69.25. 심볼과 외곽선 안쪽 경계(16px 안, 반경 100) 사이 최소 간격 29.75px(닿지 않음). 2026-12-22 영환님 지시로 확대(이전 scale 1.107·62.5%).
- **maskable**(`maskable-source.svg`): rx 0(전면 흰색), scale 1.382. 렌더 bbox x 56.25–455.75, y 68.5–442.75(폭 78.0%), 외곽선 없음 — apple-touch와 같은 배치(512 래스터 픽셀 차이 0). 지름 80% 안전영역을 의도적으로 벗어난다(§6). 2026-12-22 영환님 보고(Mac 설치 아이콘이 작음)로 확대(이전 scale 1.05·59.3%).
  - Mac Chrome이 maskable을 쓰는 근거: Chromium `web_app_shortcut_creator.mm` `UpdateIcon`은 maskable 아이콘이 있으면 `any`보다 먼저 쓴다(`kWebAppMaskableIconsOnMac` 기본 켜짐). macOS 26 이상은 시스템이 모서리를 자르고 배율은 바꾸지 않는다.
  - Safari 「Dock에 추가」: 영환님 캡처의 심볼 폭(타일의 약 60%)이 이전 maskable(59%)과 비슷해 Safari도 maskable을 고른다고 **추정**한다(소스 미확인, 예전 아이콘 캐시일 수도 있음).
- **apple-touch**(`apple-touch-source.svg`): rx 0(전면 흰색), scale 1.382. 렌더 bbox x 56.25–455.75, y 68.5–442.75(폭 78.0%), 외곽선 없음. iOS 모서리 마스크(반경 22.5% = 115.2px) 밖 심볼 픽셀 0개. iOS는 둥근 사각형으로만 자르므로 §6의 원형 안전영역을 적용하지 않는다.
- **mono**(`icon-mono.svg`): maskable과 같은 가운데 정렬, 별도 배율(scale 2.3), 말풍선·날개 2개 경로만 `#000000`(깃 선은 실루엣에 묻혀 생략).
- 16px 파비콘에서 깃 선은 식별 불가 — 실루엣(말풍선 + 날개)만 읽힌다.
- 화면 사용: 로그인·초대 카드 높이 56px(폭 auto, 비율 유지), 사이드바 머리 20px(28px `.app-mark` 박스 안, 타일 배경 없음).

## 5. 이전 심볼(이력)

- 2026-11-07 W-04b의 1안 "두 개의 겹친 원호"(Radix teal 9 `#12a594` 위 흰 원호)와 2안 "오프셋된 두 사각 모서리"는 ADR-009로 폐기했다. 기하·비교 기록은 git 이력(`git show d26b8d25:docs/07-ui-spec/ASSETS.md`)에 있다.

## 6. maskable 안전 영역 — 의도적으로 벗어남

기준: 지름 80% 원(중심 (256, 256), 반지름 0.4 × 512 = 204.8). **현재 maskable은 이 기준을 지키지 않는다.** Mac에서 심볼 폭 78%를 얻기 위한 결정이다(2026-12-22).

1. **픽셀 스캔(2026-12-22, 512px PNG, RGB 최솟값 250 미만을 심볼로 셈)** — 심볼 최대 반경 268.09px. 심볼 픽셀 중 80% 원 밖 9.67%, 지름 87% 원 밖 5.55%, 타일 내접원(반지름 256) 밖 0.48%.
2. **영향:** Android 원형 런처(이미지 폭의 약 87%만 보인다고 본 근사)에서는 날개 끝과 말풍선 꼬리가 잘린다. 사용 기기는 iPhone·iPad·Mac이고 Android는 테스트 기기뿐이라 감수한다.
3. `any`로 대체(maskable 삭제)하지 않는 이유: 모서리가 투명한 타일은 macOS가 다시 감쌀 수 있다(추정).
4. mono는 별도 배치(scale 2.3)이며 변경 없다.

## 7. 재생성 방법

SVG를 바꾸면 아래 순서로 다시 만들고 §3의 sha256을 갱신한다.

```bash
cd apps/web/public/icons
# 그림이 바뀌면 파일명 접미사를 올린다(§3 URL 변경 규칙)
for s in 192 512; do sips -s format png source.svg --resampleHeightWidth $s $s --out icon-$s-v2.png; done
sips -s format png maskable-source.svg --resampleHeightWidth 512 512 --out icon-maskable-512-v2.png
sips -s format png apple-touch-source.svg --resampleHeightWidth 180 180 --out apple-touch-icon.png
sips -s format png source.svg --resampleHeightWidth 32 32 --out /tmp/fav32.png
sips -s format ico /tmp/fav32.png --out ../favicon.ico
shasum -a 256 * ../favicon.ico
```

## 8. UI 글리프 재사용 기록 — 저장된 항목 (U §2-16, saved-design 2026-12-02)

- **새 에셋 파일 0.** PWA 아이콘·심볼(§3 파일 목록)은 바꾸지 않는다.
- 메시지 「저장됨」 표시: 반응 칩 줄 맨 앞 채운 `BookmarkIcon` 15px(U §2-16-3, 2026-12-03 saved-chip — 이전 텍스트 표지 대체).
- 사이드바 「저장된 항목」 행: `BookmarkIcon` 1개 추가를 허용한다(2026-12-03 saved-icon: `apps/web/src/ui/BookmarkIcon.tsx`로 옮겨 공용, `filled` 변형 추가. saved-chip 같은 날: 사용처 = 사이드바 행 + 반응 칩 줄 저장 표시, 툴바 버튼 제거). 방식은 그 파일의 기존 글리프와 같다 — 코드로 그린 16×16 SVG(`stroke: currentColor`, `strokeWidth 1.5`, `aria-hidden`), 형태는 오픈 아이콘 세트 Lucide(ISC) `bookmark` 형태(D §3-4 아이콘 출처와 같음). 이미지·폰트 파일·아이콘 패키지 추가 없음. 접힘 사이드바에서 글자 없이 진입점을 보여야 해서 필요하다.
- 참고 출처: 일반 관념 + Lucide(ISC, 오픈 출처).

## 9. UI 글리프 기록 — 음성 입력 (U §2-17, voice-input-spec 2026-12-03)

- **새 에셋 파일 0.** 이미지·폰트·아이콘 패키지 추가 없음. 기존 `composer-tool` 글리프(멘션·첨부)와 같은 방식 — 코드로 그린 인라인 SVG(`stroke: currentColor`, `aria-hidden`, `focusable="false"`), 24 격자 경로를 16px로 렌더.

| UI 의미 | Lucide 이름 | 경로(원문 그대로, viewBox 0 0 24 24, stroke-width 2, round cap·join) | 확인 |
|---|---|---|---|
| 음성 입력(대기) | `mic` | `<path d="M12 19v3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="13" rx="3"/>` | ✅ raw SVG 200 (lucide main `icons/mic.svg`, 2026-12-03) |
| 음성 입력 정지(듣는 중) | `square` | `<rect width="18" height="18" x="3" y="3" rx="2"/>` — 듣는 중에는 `fill: currentColor` | ✅ raw SVG 200 (`icons/square.svg`, 2026-12-03) |

- 검토 후 채택하지 않음: `mic-off`(「마이크 꺼짐·음소거」로 읽혀 정지 의미와 반대로 오해될 수 있음, U §2-17-2).
- 참고 출처: 일반 관념 + Lucide(ISC, 오픈 출처, D §3-1).

## 10. UI 글리프 기록 — 스레드 알림 끄기 (U §2-19, thread-mute-web 2026-12-07)

- **새 에셋 파일 0.** 글리프 2개는 `apps/web/src/ui/icons.tsx` 안 인라인 SVG(`viewBox 0 0 24 24`, `fill none`, 선 2, 둥근 끝·이음, `currentColor`, `aria-hidden`, `data-icon`). 아이콘 패키지·네트워크 요청 없음.

| 용도 | Lucide 이름 | 경로 | 확인 |
|---|---|---|---|
| 스레드 알림 켜짐(헤더 토글 16px) | `bell` | `<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326"/>` | 브리프 지정 경로 그대로(W-33) |
| 스레드 알림 꺼짐(헤더 토글 16px·요약 표지 12px) | `bell-off` | `<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742"/><path d="m2 2 20 20"/><path d="M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05"/>` | 브리프 지정 경로 그대로(W-33) |

- 참고 출처: 일반 관념 + Lucide(ISC, 오픈 출처, D §3-1).

## 11. UI 글리프 기록 — 나중에 알림 (U §2-20, reminders-web 2026-12-07)

- **새 에셋 파일 0.** 글리프 1개는 `apps/web/src/ui/icons.tsx` `ClockIcon` 인라인 SVG(`viewBox 0 0 24 24`, `fill none`, 선 2, 둥근 끝·이음, `currentColor`, `aria-hidden`, `focusable="false"`, `data-icon="clock"`). 아이콘 패키지·네트워크 요청 없음. 이름 `clock`은 `ui/tokens.ts` `ICON_NAMES`에 이미 있다(토큰 변경 0).

| 용도 | Lucide 이름 | 경로 | 확인 |
|---|---|---|---|
| 나중에 알림 표지(15px)·사이드바 「나중에 알림」 행(16px) | `clock` | `<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>` | 브리프 지정 경로 그대로(W-35) |

- 참고 출처: 일반 관념 + Lucide(ISC, 오픈 출처, D §3-1).

## 12. UI 글리프 기록 — 레일 묶음 (U §2-3-1, snb-rail-flyout-design 2026-12-13)

- **새 에셋 파일 0.** 새 글리프 1개는 `apps/web/src/features/sidebar/icons.tsx` `FolderIcon` 인라인 SVG — 이 파일 규칙(`viewBox 0 0 16 16`, 16 격자, 선 1.5, 둥근 끝·이음, `fill none`, `currentColor`, `aria-hidden`, `focusable="false"`)을 따른다(§10·§11의 `ui/icons.tsx` 24 격자·선 2와 다름). 아이콘 패키지·네트워크 요청 없음.

| 용도 | Lucide 이름 | 경로 | 확인 |
|---|---|---|---|
| 레일 「폴더」 묶음 버튼(16px) | `folder` | `<path d="M13.33 13.33a1.33 1.33 0 0 0 1.34-1.33V5.33A1.33 1.33 0 0 0 13.33 4H8.07a1.33 1.33 0 0 1-1.13-.6L6.4 2.6A1.33 1.33 0 0 0 5.29 2H2.67a1.33 1.33 0 0 0-1.34 1.33V12a1.33 1.33 0 0 0 1.34 1.33Z"/>` | 기존 `FolderPlusIcon`의 폴더 윤곽 경로에서 `+` 두 획을 뺀 것(직접 그림, 외부 조회 없음) |
| 레일 「채널」 묶음 버튼(16px) | `hash` | 기존 `HashIcon` 재사용 | 새 글리프 0 |
| 레일 「대화」 묶음 버튼(16px) | `message-square` | 기존 `MessageSquareIcon` 재사용 | 새 글리프 0 |

- `folder` 글리프는 레일 「폴더」 묶음에만 쓰고 펼친 사이드바 폴더 머리에는 쓰지 않는다(U §2-22-12와 같음). 상단 「채널 찾기」·「DM 시작」과 같은 글리프를 쓰는 「채널」·「대화」 묶음은 아이콘 아래 보이는 라벨로 구분한다(U §2-3-1).
- 참고 출처: 일반 관념 + Lucide(ISC, 오픈 출처, D §3-1).
