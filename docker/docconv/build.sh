#!/bin/sh
# 변환 이미지 로컬 빌드 + digest 확인(push 금지). 운영 반영 절차: docker/docconv/README.md.
# --provenance=false --sbom=false: attestation index 없이 실행 플랫폼 이미지 매니페스트 하나만 만든다 → 같은 소스·같은 빌드 캐시면 같은 digest
# (QA2 P2: attestation이 든 index는 빌드마다 digest가 바뀌고, containerd 이미지 저장소는 태그가 빠진 옛 레코드를 지운다).
# 결과 digest가 apps/server/src/modules/attachments/preview-config.ts PREVIEW_IMAGE_DIGEST와 같을 때만 고정 태그(:s6)를 옮긴다.
# 다르면 :candidate에 남기고(:s6·상수가 가리키는 이미지는 그대로) 차이를 출력한 뒤 1로 끝난다.
# :s5(S5 이미지)·:s4·:s3·:s2는 건드리지 않는다 — S6 서버로 재기동하기 전까지 운영 서버가 S5 digest를 --pull never로 참조한다(태그가 빠지면 레코드가 지워질 수 있음).
# 사용: sh docker/docconv/build.sh
set -eu
here=$(cd "$(dirname "$0")" && pwd)
config="$here/../../apps/server/src/modules/attachments/preview-config.ts"
repo=ohmyslack-docconv
expected=$(sed -n "s/^export const PREVIEW_IMAGE_DIGEST = '\(sha256:[0-9a-f]\{64\}\)';$/\1/p" "$config")
if [ -z "$expected" ]; then
  echo "build.sh: PREVIEW_IMAGE_DIGEST를 $config 에서 읽지 못함" >&2
  exit 2
fi
docker build --pull=false --provenance=false --sbom=false -t "$repo:candidate" "$here"
docker run --rm --network none --entrypoint dpkg-query "$repo:candidate" -W poppler-utils libpoppler126 tar coreutils \
  libreoffice-core libreoffice-common libreoffice-writer libreoffice-calc libreoffice-impress fonts-noto-cjk \
  default-jre-headless openjdk-17-jre-headless libreoffice-java-common ure-java python3.11-minimal libpython3.11-minimal libpython3.11-stdlib \
  chromium chromium-common
got=$(docker image inspect "$repo:candidate" --format '{{.Id}}')
if [ "$got" != "$expected" ]; then
  echo "build.sh: digest 불일치 — 상수 $expected / 빌드 $got" >&2
  echo "build.sh: $repo:candidate 에 남김($repo:s6 미변경). 내용 변경이 의도라면 사람이 확인 후 상수를 $got 로 교체하고 다시 실행" >&2
  echo "$got"
  exit 1
fi
docker tag "$repo:candidate" "$repo:s6"
docker rmi "$repo:candidate" >/dev/null
echo "$got"
