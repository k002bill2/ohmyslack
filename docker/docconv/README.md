# docconv — 미리보기 변환 이미지(로컬 전용, push 금지)

운영 반영: 운영 호스트(같은 Docker 데몬)에서 `sh docker/docconv/build.sh` → 마지막 줄 digest가 `preview-config.ts` `PREVIEW_IMAGE_DIGEST`와 같고 EXIT 0인지 확인 → 서버 재기동.
digest는 attestation 없는 실행 플랫폼 매니페스트라 같은 소스·같은 빌드 캐시면 몇 번을 다시 빌드해도 같다(`:s2` 태그가 그 레코드를 붙잡는다 — 태그를 지우면 `--pull never` 실행이 해석 불가).
EXIT 1(불일치)이면 `:s2`와 상수는 그대로이고 새 빌드는 `:candidate`에 남는다 — 캐시가 없는 재빌드(apt 계층 재생성)·플랫폼 차이·Dockerfile 변경이 원인이다.
의도한 변경이면 출력된 새 digest를 운영 기록에 남기고 상수를 교체한 뒤 `PREVIEW_REAL=1` 실변환을 통과시키고 build.sh를 다시 돌려 EXIT 0을 확인한다.
