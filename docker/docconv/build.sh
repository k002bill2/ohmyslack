#!/bin/sh
# 변환 이미지 로컬 빌드 + digest 산출(push 금지). 출력 마지막 줄의 sha256을
# apps/server/src/modules/attachments/preview-config.ts PREVIEW_IMAGE_DIGEST에 옮긴다(사람 확인 후).
# 사용: sh docker/docconv/build.sh
set -eu
here=$(cd "$(dirname "$0")" && pwd)
docker build --pull=false -t ohmyslack-docconv:s2 "$here"
docker run --rm --network none --entrypoint dpkg-query ohmyslack-docconv:s2 -W poppler-utils libpoppler126 tar coreutils
docker image inspect ohmyslack-docconv:s2 --format '{{.Id}}'
