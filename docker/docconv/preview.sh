#!/bin/sh
# 미리보기 변환 고정 명령(ADR-005, TRD §6-1-2 (3)). 입력은 읽기 전용 bind /in/in.bin 하나, 출력은 tar stdout 하나.
# 인자: 서버가 판정 MIME으로 정한 고정 필터 이름(S2 = pdf만). 사용자 입력(파일명·MIME 문자열)은 들어오지 않는다.
# stdout = ustar 스트림만(항목: info + p-<n>.png). 도구 출력은 모두 /dev/null 또는 tmpfs 파일로 보낸다.
# 전체는 서버가 붙인 `timeout -s KILL`(PREVIEW_INNER_TIMEOUT_MS) 안에서 돈다 — 정본 마감은 호스트 타이머.
set -u
[ "${1:-}" = pdf ] || exit 64
umask 077
OUT=/work/out
IN=/in/in.bin
mkdir -p "$OUT" /work/meta || exit 70
pages=""
encrypted=0
if pdfinfo "$IN" >/work/meta/info.txt 2>/work/meta/err.txt; then
  pages=$(sed -n 's/^Pages:[[:space:]]*//p' /work/meta/info.txt | head -n 1)
elif grep -q 'Incorrect password' /work/meta/err.txt; then
  # 사용자 암호가 있어야 여는 PDF만 encrypted(소유자 암호만 있는 PDF는 그대로 렌더된다).
  encrypted=1
fi
if [ "$encrypted" = 0 ] && [ -n "$pages" ]; then
  # 도중 실패(메모리 초과 강제 종료 등)면 일부만 그린 쪽이 ready로 저장되지 않게 Pages를 비운다 → 서버 conversion_failed.
  pdftoppm -png -r 150 -scale-to 1600 -f 1 -l 20 "$IN" "$OUT/p" >/dev/null 2>&1 || pages=""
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
printf 'pdf=1\npages=%s\nencrypted=%s\n' "$pages" "$encrypted" > info
set -- info
for f in p-*.png; do
  [ -e "$f" ] && set -- "$@" "$f"
done
exec tar --format=ustar -cf - -- "$@"
