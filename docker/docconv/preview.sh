#!/bin/sh
# 미리보기 변환 고정 명령(ADR-005, TRD §6-1-2 (3)). 입력은 읽기 전용 bind /in/in.bin 하나, 출력은 tar stdout 하나.
# 인자: 서버가 판정 MIME으로 정한 고정 필터 이름(pdf · Office 9종 · hwp·hwpx(H2Orestart) · sanitize-html(HTML 허용 목록 정화) · html-snap(정화 HTML → 페이지 PNG)).
# 사용자 입력(파일명·MIME 문자열)은 들어오지 않는다.
# stdout = ustar 스트림만(PDF·Office·HWP·html-snap: info + p-<n>.png / sanitize-html: info + index.html). 도구 출력은 모두 /dev/null 또는 tmpfs 파일로 보낸다.
# 전체는 서버가 붙인 `timeout -s KILL`(PREVIEW_INNER_TIMEOUT_MS) 안에서 돈다 — 정본 마감은 호스트 타이머.
set -u
case "${1:-}" in
  pdf | docx | docm | doc | xlsx | xlsm | xls | pptx | pptm | ppt | hwp | hwpx | sanitize-html | html-snap) filter=$1 ;;
  *) exit 64 ;;
esac
umask 077
OUT=/work/out
IN=/in/in.bin
mkdir -p "$OUT" /work/meta || exit 70
if [ "$filter" = sanitize-html ]; then
  # HTML은 PNG로 그리지 않는다(ADR-005 §7 D1 원안 복귀): 허용 목록 정화(python3.11 표준 라이브러리 html.parser) → info + index.html.
  # -I(격리: 환경 변수·사용자 site 무시) -S(site 미적재) -B(.pyc 쓰기 0 — 루트 읽기 전용). 실패면 비영 종료 → 서버 conversion_failed.
  /usr/bin/python3.11 -I -S -B /opt/docconv/sanitize_html.py "$IN" "$OUT" >/dev/null 2>&1 || exit 70
  cd "$OUT" || exit 70
  exec tar --format=ustar -cf - -- info index.html
fi
PDF=$IN
# pdftoppm 긴 변(-scale-to): PDF·Office·HWP = 1600(PREVIEW_MAX_EDGE_PX). html-snap만 아래에서 바꾼다.
edge=1600
if [ "$filter" = html-snap ]; then
  # 좁은 화면 「전체 보기」(ADR-005 §7 D1-a): 입력은 서버가 저장한 정화 HTML(sanitize-html 출력)뿐이다. 정화기 고정 접두
  # ([<!doctype html>]<meta charset="utf-8">, sanitize_html.py)로 시작하지 않으면 정화본이 아니라고 보고 거부한다(다층 방어).
  # 접두 바로 뒤(문서의 어떤 자원보다 앞)에 CSP meta를 넣는다: 스크립트·외부 요청·file iframe 0(스파이크 실측). 쪽 크기·배경 인쇄 규칙은
  # 문서 끝에 둬서 문서 자체 @page보다 나중 규칙이 되게 한다. 사용자 데이터 디렉터리·HOME은 tmpfs(/work).
  export HOME=/work/home
  mkdir -p /work/home /work/snap /work/pdf || exit 70
  cs='<meta charset="utf-8">'
  if [ "$(head -c 37 "$IN")" = "<!doctype html>$cs" ]; then n=37
  elif [ "$(head -c 22 "$IN")" = "$cs" ]; then n=22
  else exit 65
  fi
  {
    head -c "$n" "$IN"
    printf '%s' "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:\">"
    tail -c +"$((n + 1))" "$IN"
    printf '%s' '<style>@page{size:1280px 1800px;margin:0}html{-webkit-print-color-adjust:exact;print-color-adjust:exact}</style>'
  } >/work/snap/page.html || exit 70
  # --no-sandbox: 비루트 컨테이너의 Docker 기본 seccomp가 Chromium 샌드박스(user namespace)를 막는다 — 격리는 컨테이너(read-only·cap-drop·
  # network none·no-new-privileges)와 CSP가 맡는다(README). 종료 코드는 쓰지 않는다 — 성공 = PDF 존재 + Pages > 0(아래 pdfinfo).
  chromium --headless --no-sandbox --disable-gpu --no-first-run --no-default-browser-check --disable-extensions --disable-sync \
    --disable-background-networking --disable-component-update --disable-default-apps --disable-breakpad --mute-audio \
    --user-data-dir=/work/prof --no-pdf-header-footer --print-to-pdf=/work/pdf/in.pdf file:///work/snap/page.html >/dev/null 2>&1
  rm -f -- /work/snap/page.html
  PDF=/work/pdf/in.pdf
  # 스냅샷 쪽은 긴 변 2700(1280×1800 CSS px × DPR 1.5 → 1920×2700 PNG) — 좁은 화면 확대 가독성(TRD §6-1-2 (8), docprev-sharp 실측).
  # PDF·Office·HWP는 1600 그대로. 서버는 스냅샷 쪽만 PREVIEW_SNAPSHOT_MAX_EDGE_PX로 IHDR을 다시 검사한다.
  edge=2700
elif [ "$filter" != pdf ]; then
  # Office·HWP → PDF. 형식 판정은 서버가 끝냈다: 고정 확장자 이름으로 복사해 LibreOffice 형식 감지가 확장자를 따르게 한다(in.bin을 그대로 주지 않음).
  # 사용자 프로필은 매번 tmpfs에 새로 만든다(이미지 틀 복사). 매크로·VBA·링크 갱신 잠금은 이미지 공유 계층(lockdown.xcd, finalized)이 정본.
  export HOME=/work/home
  mkdir -p /work/home /work/src /work/pdf || exit 70
  cp -R /opt/docconv/profile /work/profile || exit 70
  cp -- "$IN" "/work/src/in.$filter" || exit 70
  soffice --headless --norestore --nologo --nolockcheck -env:UserInstallation=file:///work/profile \
    --convert-to pdf --outdir /work/pdf "/work/src/in.$filter" >/dev/null 2>&1
  # 종료 코드는 성공 판정에 쓰지 않는다(로드 실패에도 0 — 실측). 성공 = PDF 존재 + Pages > 0(아래 pdfinfo).
  rm -f -- "/work/src/in.$filter"
  PDF=/work/pdf/in.pdf
fi
pdf=0
pages=""
encrypted=0
if [ -f "$PDF" ]; then
  pdf=1
  if pdfinfo "$PDF" >/work/meta/info.txt 2>/work/meta/err.txt; then
    pages=$(sed -n 's/^Pages:[[:space:]]*//p' /work/meta/info.txt | head -n 1)
  elif grep -q 'Incorrect password' /work/meta/err.txt; then
    # 사용자 암호가 있어야 여는 PDF만 encrypted(소유자 암호만 있는 PDF는 그대로 렌더된다). Office 암호 문서는 PDF가 생기지 않아 pdf=0 → conversion_failed.
    encrypted=1
  fi
fi
if [ "$encrypted" = 0 ] && [ -n "$pages" ]; then
  # 도중 실패(메모리 초과 강제 종료 등)면 일부만 그린 쪽이 ready로 저장되지 않게 Pages를 비운다 → 서버 conversion_failed.
  if [ "$filter" = html-snap ] && [ "$pages" -gt 1 ] 2>/dev/null; then
    # 스냅샷은 쪽마다 벡터(svg)를 다시 그려 래스터가 대부분이다 — 쪽 범위를 반으로 나눠 2병렬(--cpus 2, 스파이크 30.9 → 19.4 s). 둘 중 하나라도 실패하면 비운다.
    last=$pages
    [ "$last" -gt 20 ] && last=20
    half=$(((last + 1) / 2))
    pdftoppm -png -r 150 -scale-to "$edge" -f 1 -l "$half" "$PDF" "$OUT/p" >/dev/null 2>&1 &
    a=$!
    pdftoppm -png -r 150 -scale-to "$edge" -f "$((half + 1))" -l "$last" "$PDF" "$OUT/p" >/dev/null 2>&1 &
    b=$!
    wait "$a" || pages=""
    wait "$b" || pages=""
  else
    pdftoppm -png -r 150 -scale-to "$edge" -f 1 -l 20 "$PDF" "$OUT/p" >/dev/null 2>&1 || pages=""
  fi
fi
cd "$OUT" || exit 70
# pdftoppm은 전체 쪽수 자릿수로 0을 채운다(p-00001.png) — 서버 이름 규칙(^p-\d{1,2}\.png$)에 맞게 p-<n>.png로 바꾼다.
for f in p-*.png; do
  [ -e "$f" ] || continue
  n=${f#p-}
  n=${n%.png}
  n=$(expr "$n" + 0) || continue
  [ "$f" = "p-$n.png" ] || mv -- "$f" "p-$n.png"
done
printf 'pdf=%s\npages=%s\nencrypted=%s\n' "$pdf" "$pages" "$encrypted" > info
set -- info
for f in p-*.png; do
  [ -e "$f" ] && set -- "$@" "$f"
done
exec tar --format=ustar -cf - -- "$@"
