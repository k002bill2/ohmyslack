# 앱 심볼·PWA 아이콘 에셋 (W-04b)

> 정본: DESIGN_REFERENCE §9-1(심볼 원칙)·§9-2(산출물 세트)·§2-2/§2-3(금지·경로 규칙), ADR-009(앱 이름·로고, 2026-12-21), CLEANROOM 4-1.
> manifest·HTML `<link>` 연결은 W-11 범위이며 이 문서는 파일 자체만 다룬다.

## 1. 제작 방식

- **참고 출처: 영환님 Figma 원본(독자 제작).** 2026-12-21 채택(ADR-009). 다른 메신저 앱의 로고·아이콘을 보거나 참고하지 않았다.
- 심볼은 Figma에서 내보낸 `path`(곡선)만으로 된 SVG를 도형·색 변경 없이 쓴다. 정사각 타일·maskable 배치는 Designer 캡처 레인(logo-brand-cap)이 심볼을 `transform`으로 배치한 것이다.
- 배제 모티프(DESIGN_REFERENCE §9-1): `#`·격자·4색 바람개비·모노그램 S — 해당 없음. 말풍선은 영환님 결정으로 허용(단일 teal + 흰 날개).
- PNG·ICO는 macOS `sips`로 SVG에서 래스터화했다(npm 의존성 없음, 2026-12-21 재생성).
  - `sips -s format png <svg> --resampleHeightWidth N N --out <png>`
  - favicon.ico: 32px PNG → `sips -s format ico` (`file` 결과 "MS Windows icon resource - 1 icon, 32x32, 32 bits/pixel").

## 2. 사용 색 (로고 전용 — UI 색 토큰 아님)

| 용도 | 값 | 출처 |
|---|---|---|
| 말풍선 | `#02BDAE` | 영환님 Figma 원본 |
| 날개(다크 심볼·아이콘) | `#F4F8FA` | 영환님 Figma 원본 |
| 깃 선 | `#022331` | 영환님 Figma 원본 |
| 앱 아이콘 타일 배경 | `#10182A` | 영환님 Figma 원본(앱 아이콘 시안) |
| mono 심볼 | `#000000`(알파만 의미) | — (monochrome 아이콘은 알파 채널만 사용) |

- 라이트 심볼(`symbol-light.svg`)은 Figma 라이트 변형 그대로(외곽선 포함 여러 색) — 값은 파일이 정본이다.
- 그라데이션·그림자 없음. `check:design-tokens`는 `public/icons/*`의 경로만 검사하고 SVG 안 색은 스캔하지 않는다(토큰 추가 0).
- 다크 탭 바탕에서 `#10182A` 타일 가장자리 대비가 낮아 파비콘 타일 경계가 흐리다(심볼 자체는 선명, logo-brand-cap 관찰).

## 3. 파일 목록

| 파일 (`apps/web/public/` 기준) | 크기(px) | 바이트 | `purpose` / 용도 | sha256 |
|---|---|---|---|---|
| `icons/source.svg` | viewBox 512 | 2115 | any 타일 원본(rx 116, 심볼 scale 2.475) | `deb394fd5b737f936be6b552616aad468cf9a52fc6b302d168b2beb4b19ab1b1` |
| `icons/maskable-source.svg` | viewBox 512 | 2061 | maskable·apple-touch 원본(전면 배경, 심볼 scale 2.3) | `7772c0d46ba77f08e2579151644de45bf747c9404e80d8e460c4c28641fd257a` |
| `icons/symbol-light.svg` | viewBox 289×271 | 3649 | 로그인·사이드바 심볼(라이트) | `51948faa6e0bf6d8d34fb7e47a3ef9c4095d244d21654fee1dde65fabe4b8405` |
| `icons/symbol-dark.svg` | viewBox 138×128 | 1754 | 로그인·사이드바 심볼(다크, `prefers-color-scheme: dark`) | `605227fb020c4a7fd1e75bdd99eb7b9968c33483bdc0538a208396ae02a36021` |
| `icons/icon-192.png` | 192×192 | 8890 | `any` (모서리 투명) | `b309b840314448d6e5de0d1839ca791df8ba8ab29a94fbefa1c36d326c661353` |
| `icons/icon-512.png` | 512×512 | 28418 | `any` (모서리 투명) | `abcce3a5f8f266cd84492693477aeb64ad19e3ec72a863ab61c24da87fc91c26` |
| `icons/icon-maskable-512.png` | 512×512 | 22139 | `maskable` (전면 불투명) | `5926a97f104db178aeb9aa9862f6f9284a5d43d692e6ae9738a753927b346400` |
| `icons/icon-mono.svg` | viewBox 512 | 1580 | `monochrome` (투명 배경 단색 실루엣, scale 2.3) | `06e979ebaf05a6cfc48678b893e4c4876abe4b28cc324b7deb574ee88630d55b` |
| `icons/apple-touch-icon.png` | 180×180 | 6260 | apple-touch (maskable-source에서, 전면 불투명 — iOS가 라운드 처리) | `50296f5a00f6ad84341b16a845eada09b1d067cf2154fbbcb50a7f608a4261a2` |
| `icons/favicon.svg` | viewBox 512 | 2002 | `<link rel="icon" type="image/svg+xml">` (source.svg와 같은 도형, 주석만 다름) | `3ce505016ac260d28db81c759b4be90c23d6691cb5c39493a29d587fb3d5cec6` |
| `favicon.ico` | 32×32 | 4414 | 브라우저 기본 요청 경로(§2-3-2 예외 1개) | `9e647d70ae57080b5a1f77c0c67c31b16a630538f8b1e468b0f6865ae3da4bda` |

- 2안 비교용 `icons/alt-source.svg`는 2026-12-21 삭제했다(manifest·코드 미사용, 참조는 이 문서와 `vite.config.ts` 주석뿐이었음).
- 크기 증명: `sips -g pixelWidth -g pixelHeight apps/web/public/icons/*.png apps/web/public/favicon.ico` → 180/192/512/512/32 (2026-12-21 실행).
- SW precache(`vite.config.ts` `PUBLIC_SHELL`): 래스터·favicon·mono·심볼 2종. 원본 `source.svg`·`maskable-source.svg`는 제외.

## 4. 심볼 기하 (logo-brand-cap 실측)

- 원본 앱 아이콘 207×203(비정사각, rx 47 = 22.7%). 심볼 bbox x 38.25–167.75, y 40.75–162.0 → 129.5×121.25, 중심 (103, 101.375).
- **any 타일**(`source.svg`·`favicon.svg`): viewBox 512, rx 116(22.7%), 배경 `#10182A`, `translate(256 256) scale(2.475) translate(-103 -101.375)`. 렌더 bbox x 96–416, y 106–406 → 폭 62.5%·높이 58.6%.
- **maskable**(`maskable-source.svg`): rx 0(전면 채움), scale 2.3(폭 58%).
- **mono**(`icon-mono.svg`): maskable과 같은 배치(scale 2.3), 말풍선·날개 2개 경로만 `#000000`(깃 선은 실루엣에 묻혀 생략).
- 16px 파비콘에서 깃 선은 식별 불가 — 실루엣(말풍선 + 날개)만 읽힌다.
- 화면 사용: 로그인·초대 카드 높이 56px(폭 auto, 비율 유지), 사이드바 머리 20px(28px `.app-mark` 박스 안, 타일 배경 없음).

## 5. 이전 심볼(이력)

- 2026-11-07 W-04b의 1안 "두 개의 겹친 원호"(Radix teal 9 `#12a594` 위 흰 원호)와 2안 "오프셋된 두 사각 모서리"는 ADR-009로 폐기했다. 기하·비교 기록은 git 이력(`git show d26b8d25:docs/07-ui-spec/ASSETS.md`)에 있다.

## 6. maskable 안전 영역 확인

기준: 심볼이 중심 (256, 256) 기준 반지름 0.4 × 512 = **204.8** 원 안(지름 80% 원).

1. **픽셀 스캔(logo-brand-cap)** — scale 2.3 배치의 심볼 최대 반경 **200.2px ≤ 204.8 → 통과**(여유 4.6px).
2. any 타일 배치(scale 2.475)는 최대 반경 215.1px > 204.8 이라 maskable로 재사용할 수 없다 — 날개 끝이 원 밖으로 나간다. 그래서 maskable·mono·apple-touch는 scale 2.3을 쓴다.
3. 수동 확인(권장): Chrome DevTools → Application → Manifest → "Show only the minimum safe area for maskable icons".

## 7. 재생성 방법

SVG를 바꾸면 아래 순서로 다시 만들고 §3의 sha256을 갱신한다.

```bash
cd apps/web/public/icons
for s in 192 512; do sips -s format png source.svg --resampleHeightWidth $s $s --out icon-$s.png; done
sips -s format png maskable-source.svg --resampleHeightWidth 512 512 --out icon-maskable-512.png
sips -s format png maskable-source.svg --resampleHeightWidth 180 180 --out apple-touch-icon.png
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
