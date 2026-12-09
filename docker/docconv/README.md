# docconv — 미리보기 변환 이미지(로컬 전용, push 금지)

내용(S3): `debian:bookworm-slim`(digest 고정) + poppler-utils·libpoppler126 `22.12.0-2+deb12u3` + LibreOffice `4:7.4.7-1+deb12u14`(writer·calc·impress, `--no-install-recommends`) + `fonts-noto-cjk` `1:20220127+repack1-1`(OFL) + 비루트 uid 10001.
크기: 디스크 967 MB / 콘텐츠 281 MB(2026-12-10 arm64, Docker Desktop `docker images`). 캐시 없는 첫 빌드 ≈45초, 캐시 있는 재빌드 ≈1초.
JRE·H2Orestart(HWP)는 S4에서 더한다.

파일:
- `Dockerfile` — 패키지 리비전까지 고정. 리비전이 미러에서 빠지면(새 보안 리비전 공개) `apt-get install`이 실패한다 — 의도한 정지다. 새 리비전으로 ARG를 올리고 아래 「재측정」을 통과시킨 뒤 digest를 교체한다.
- `lockdown.xcd` — LibreOffice 공유 설정 계층(`share/registry/zz-ohmyslack-lockdown.xcd`)에 **finalized**로 굽는 잠금: 매크로(`MacroSecurityLevel=3`·`DisableMacrosExecution=true`), Writer·Calc·Impress VBA `Load=false`(Writer·Calc `Executable=false`), 링크 갱신 안 함(Writer `Update/Link=0`·Calc `Update/Link=1`), `BlockUntrustedRefererLinks=true`. 사용자 프로필이 덮어쓸 수 없다.
  - 정정(SEC S3-SEC-01, 7.4.7 실측): Calc `Load=false`는 xlsm에 **효과가 없다** — VBA가 문서 Basic 라이브러리에 `Rem` 주석으로 적재된다. Calc의 실효 통제는 `Executable=false` + 공통 매크로 키 + 변환 모드(`--convert-to`)다(Writer는 `Load=false` 유효 — S3 docm odt는 유효 zip인데 Basic 모듈 0, 잠금 없는 대조 이미지 + 위험 프로필은 같은 표본을 `Basic/Project/{ThisDocument,Module1}.xml`로 적재 — 적재 대조로 미적재 입증, docprev-s3-fix2). 이 정정은 `lockdown.xcd` 주석이 아니라 여기에 둔다 — 그 파일은 주석까지 이미지에 COPY되므로 주석만 바꿔도 digest가 바뀐다.
  - 문서 로드 중 gnupg(`gpg`·`gpgconf`·`gpgsm`)가 실행된다(`libreoffice-core` 의존, SEC S3-SEC-03 — 공격면은 THREAT_MODEL TM-ATT-13).
- `registrymodifications.xcu` — 요청마다 tmpfs `/work/profile/user`로 복사하는 사용자 프로필 틀(같은 매크로 값 + 첫 실행·잠금 파일 끔).
- `preview.sh` — 고정 필터(`pdf`·`docx`·`docm`·`doc`·`xlsx`·`xlsm`·`xls`·`pptx`·`pptm`·`ppt`)만 받는다. Office는 `soffice --convert-to pdf` → 같은 PDF 경로(`pdfinfo`·`pdftoppm`). 출력은 tar(`info` + `p-<n>.png`) stdout.
- `build.sh` — 로컬 빌드 + digest 확인.

운영 반영: 운영 호스트(같은 Docker 데몬)에서 `sh docker/docconv/build.sh` → 마지막 줄 digest가 `preview-config.ts` `PREVIEW_IMAGE_DIGEST`와 같고 EXIT 0인지 확인 → 서버 재기동.
digest는 attestation 없는 실행 플랫폼 매니페스트라 같은 소스·같은 빌드 캐시면 몇 번을 다시 빌드해도 같다(`:s3` 태그가 그 레코드를 붙잡는다 — 태그를 지우면 `--pull never` 실행이 해석 불가).
`:s2`(S2 이미지)는 S3 서버로 재기동을 마칠 때까지 지우지 않는다 — 그 전의 운영 서버는 S2 digest를 참조한다. 재기동 뒤 `/preview`가 정상이면 `:s2` 정리는 사람이 판단한다.
EXIT 1(불일치)이면 `:s3`와 상수는 그대로이고 새 빌드는 `:candidate`에 남는다 — 캐시가 없는 재빌드(apt 계층 재생성)·플랫폼 차이·Dockerfile 변경이 원인이다.
의도한 변경이면 출력된 새 digest를 운영 기록에 남기고 상수를 교체한 뒤 아래 재측정을 통과시키고 build.sh를 다시 돌려 EXIT 0을 확인한다.

재측정(리비전·Dockerfile·잠금 설정이 바뀔 때마다, TRD §6-1-2 (3)): `PREVIEW_REAL=1 pnpm --filter @ohmyslack/server exec vitest run test/attachments/preview-real.unit.test.ts test/attachments/preview-office-real.unit.test.ts`
+ 대조 이미지 `PREVIEW_CONTROL_IMAGE=ohmyslack-docconv-spike:20261209-base` **필수** — 없으면 「대조」 it이 skipped로 남고 그 회차는 재측정 통과로 치지 않는다(대조 없이는 S3 표식 0이 「막혔다」와 「실행 기회가 없었다」를 구별하지 못한다). 매크로 표식 미생성(위험 사용자 프로필로 열기 모드까지), **VBA 표본(xlsm `Workbook_Open`·`Auto_Open`, docm `Document_Open`·`AutoOpen` — 표식 0, 대조 이미지 xlsm 실행, Calc ods 모듈 `Rem` 주석·`Option VBASupport` 없음, docm odt 유효 zip·Basic 0 / 대조 odt Basic 적재)**, 외부 링크 문서, 폭탄 입력, 암호 문서, 형식별 실변환. LibreOffice 메이저·마이너 버전이 바뀌면 잠금 키 경로를 새 `registry/main.xcd`에서 다시 확인한다(경로가 틀린 키는 오류 없이 무시된다).
대조 이미지 만드는 법: 스파이크 base Dockerfile(`docprev-spike` 워크트리 `dev/active/docprev-spike/docker/Dockerfile`, 잠금 없는 같은 LibreOffice 7.4.7)로 `docker build --target base -t ohmyslack-docconv-spike:20261209-base <그 폴더>` — 로컬 전용, push 금지.
