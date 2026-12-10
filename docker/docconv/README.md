# docconv — 미리보기 변환 이미지(로컬 전용, push 금지)

내용(S5): `debian:bookworm-slim`(digest 고정) + poppler-utils·libpoppler126 `22.12.0-2+deb12u3` + LibreOffice `4:7.4.7-1+deb12u14`(writer·calc·impress, `--no-install-recommends`) + `fonts-noto-cjk` `1:20220127+repack1-1`(OFL) + JRE(`default-jre-headless` `2:1.17-74`·`openjdk-17-jre-headless` `17.0.21.1+2-1~deb12u1`) + `libreoffice-java-common`·`ure-java` `4:7.4.7-1+deb12u14` + **H2Orestart 0.9.0**(공유 확장) + **python3.11**(`python3.11-minimal`·`libpython3.11-minimal`·`libpython3.11-stdlib` `3.11.2-6+deb12u9`, 별도 계층 — HTML 허용 목록 정화기 `sanitize_html.py`, 표준 라이브러리만) + 비루트 uid 10001.
크기: 디스크 1.25 GB / 콘텐츠 353 MB(S4, 2026-12-10 arm64, Docker Desktop `docker images` — S3 967 MB / 281 MB). 캐시 있는 재빌드 ≈1초. 고정 태그 `:s5`(S5 = S4 + python3.11 계층 + 정화기, 2026-12-10 — `:s4`는 운영 서버가 S5로 재기동할 때까지 지우지 않는다).

H2Orestart(HWP·HWPX 가져오기 필터, https://github.com/ebandal/H2Orestart):
- 라이선스 **GPL-3.0**. 우리 코드와 링크하지 않고 이미지 안 LibreOffice 확장(별도 JVM 프로세스)으로만 실행하며, 이미지는 외부에 배포하지 않는다(push 금지 — 로컬 전용). 저장소에는 확장 바이너리를 두지 않고 Dockerfile의 sha256 고정 다운로드 줄만 둔다. GPL 의무 범위 판단은 ADR-005 §5(확인 필요).
- 확보: 공식 릴리스 자산 `https://github.com/ebandal/H2Orestart/releases/download/v0.9.0/H2Orestart.oxt`를 `ADD --checksum=sha256:3d7e1475…4708`로 받는다(불일치면 빌드 실패) → `/opt/docconv/H2Orestart.oxt`(출처 기록용으로 남김) → `unopkg add --shared`.
- 대조(docprev-s4): GitHub 릴리스 API 자산 `digest` = 위 sha256, 받은 `.oxt` 안 13개 파일 sha256 = 스파이크 이미지(`ohmyslack-docconv-spike:20261209`) 설치본 = S4 이미지 설치본(전부 일치).
- JRE는 LibreOffice Java 스크립트 제공자(`ScriptProviderForJava.jar`)와 예제 Java 매크로(`share/Scripts/java`)도 함께 들인다 — 실행 통제는 공통 매크로 키(`lockdown.xcd`)·변환 모드·네트워크 0(실측: TRD §6-1-2 S4 절, `preview-hwp-html-real.unit.test.ts`).

파일:
- `Dockerfile` — 패키지 리비전까지 고정. 리비전이 미러에서 빠지면(새 보안 리비전 공개) `apt-get install`이 실패한다 — 의도한 정지다. 새 리비전으로 ARG를 올리고 아래 「재측정」을 통과시킨 뒤 digest를 교체한다.
- `lockdown.xcd` — LibreOffice 공유 설정 계층(`share/registry/zz-ohmyslack-lockdown.xcd`)에 **finalized**로 굽는 잠금: 매크로(`MacroSecurityLevel=3`·`DisableMacrosExecution=true`), Writer·Calc·Impress VBA `Load=false`(Writer·Calc `Executable=false`), 링크 갱신 안 함(Writer `Update/Link=0`·Calc `Update/Link=1`), `BlockUntrustedRefererLinks=true`. 사용자 프로필이 덮어쓸 수 없다.
  - 정정(SEC S3-SEC-01, 7.4.7 실측): Calc `Load=false`는 xlsm에 **효과가 없다** — VBA가 문서 Basic 라이브러리에 `Rem` 주석으로 적재된다. Calc의 실효 통제는 `Executable=false` + 공통 매크로 키 + 변환 모드(`--convert-to`)다(Writer는 `Load=false` 유효 — S3 docm odt는 유효 zip인데 Basic 모듈 0, 잠금 없는 대조 이미지 + 위험 프로필은 같은 표본을 `Basic/Project/{ThisDocument,Module1}.xml`로 적재 — 적재 대조로 미적재 입증, docprev-s3-fix2). 이 정정은 `lockdown.xcd` 주석이 아니라 여기에 둔다 — 그 파일은 주석까지 이미지에 COPY되므로 주석만 바꿔도 digest가 바뀐다.
  - 문서 로드 중 gnupg(`gpg`·`gpgconf`·`gpgsm`)가 실행된다(`libreoffice-core` 의존, SEC S3-SEC-03 — 공격면은 THREAT_MODEL TM-ATT-13).
- `registrymodifications.xcu` — 요청마다 tmpfs `/work/profile/user`로 복사하는 사용자 프로필 틀(같은 매크로 값 + 첫 실행·잠금 파일 끔).
- `preview.sh` — 고정 필터(`pdf`·`docx`·`docm`·`doc`·`xlsx`·`xlsm`·`xls`·`pptx`·`pptm`·`ppt`·`hwp`·`hwpx`·`sanitize-html`)만 받는다(서버 `PREVIEW_FILTERS`와 같은 목록 — `preview-worker.unit.test.ts`가 대조). Office·HWP는 `soffice --convert-to pdf` → 같은 PDF 경로(`pdfinfo`·`pdftoppm`), 출력 tar(`info` + `p-<n>.png`). `sanitize-html`은 `/usr/bin/python3.11 -I -S -B /opt/docconv/sanitize_html.py`(격리 모드·site 미적재·.pyc 쓰기 0) → 출력 tar(`info`(`html=1`·`truncated=<0|1>`) + `index.html`). HTML은 LibreOffice를 타지 않는다(ADR-005 §7 D1 원안 복귀 — S4 `HTML (StarWriter)` PNG 렌더는 현대 CSS가 깨져 폐기, 2026-12-10).
- `sanitize_html.py` — HTML 허용 목록 정화기(TRD §6-1-2 (7) 표가 정본 목록). 입력 앞 `PREVIEW_TEXT_MAX_BYTES`(1 MiB)만 UTF-8 경계에서 읽고, 허용 태그·속성만 다시 직렬화(텍스트·속성 이스케이프, `<style>` 안 `<`·백슬래시는 CSS 이스케이프)한다. 외부 URL 0(img `src`는 `data:image/(png|jpeg|gif|webp)`만), 스크립트·`on*`·`link`·`meta`·`base`·`iframe`류·`form`·`svg`·`math` 제거, CSS `url()`·`@import`·`@font-face`·`image-set` 등 무력화. 결과를 다시 정화해도 같은 바이트(멱등 — `preview-html-real.unit.test.ts`). 이 파일을 바꾸면 이미지 digest가 바뀐다(상수 교체 절차 아래).
- `build.sh` — 로컬 빌드 + digest 확인.

운영 반영(S5): `pnpm --filter @ohmyslack/server migrate`(0016 `attachment_html_renders` — 새 서버는 0016 없으면 기동 거부) → 운영 호스트(같은 Docker 데몬)에서 `sh docker/docconv/build.sh` → 마지막 줄 digest가 `preview-config.ts` `PREVIEW_IMAGE_DIGEST`와 같고 EXIT 0인지 확인(`:s5` 태그) → 서버 재기동. `:s4`는 재기동 뒤 `/preview`·`/render`가 정상일 때 사람이 정리를 판단한다.
digest는 attestation 없는 실행 플랫폼 매니페스트라 같은 소스·같은 빌드 캐시면 몇 번을 다시 빌드해도 같다(`:s4` 태그가 그 레코드를 붙잡는다 — 태그를 지우면 `--pull never` 실행이 해석 불가).
`:s3`(S3 이미지)는 S4 서버로 재기동을 마칠 때까지 지우지 않는다 — 그 전의 운영 서버는 S3 digest를 참조한다. 재기동 뒤 `/preview`가 정상이면 `:s3`·`:s2` 정리는 사람이 판단한다. ADD 계층(원격 자산)이 있어 캐시 없는 재빌드는 unopkg 설치 폴더 이름(무작위)까지 달라져 digest가 바뀐다 — 운영 호스트 첫 빌드 digest를 운영 기록에 남기고 상수를 교체하는 절차는 S3와 같다.
EXIT 1(불일치)이면 `:s4`와 상수는 그대로이고 새 빌드는 `:candidate`에 남는다 — 캐시가 없는 재빌드(apt 계층 재생성)·플랫폼 차이·Dockerfile 변경이 원인이다.
의도한 변경이면 출력된 새 digest를 운영 기록에 남기고 상수를 교체한 뒤 아래 재측정을 통과시키고 build.sh를 다시 돌려 EXIT 0을 확인한다.

재측정(리비전·Dockerfile·잠금 설정이 바뀔 때마다, TRD §6-1-2 (3)): `PREVIEW_REAL=1 pnpm --filter @ohmyslack/server exec vitest run --no-file-parallelism test/attachments/preview-real.unit.test.ts test/attachments/preview-office-real.unit.test.ts test/attachments/preview-hwp-html-real.unit.test.ts test/attachments/preview-html-real.unit.test.ts`
(`--no-file-parallelism` 필수 — 각 it이 「잔여 컨테이너 0」을 단언하므로 파일을 동시에 돌리면 다른 파일의 실행 중 컨테이너가 잡힌다, S4 실측) + 대조 이미지 `PREVIEW_CONTROL_IMAGE=ohmyslack-docconv-spike:20261209-base` **필수**(S4 Java 대조는 선택 `PREVIEW_JAVA_CONTROL_IMAGE=ohmyslack-docconv-spike:20261209`) — 없으면 「대조」 it이 skipped로 남고 그 회차는 재측정 통과로 치지 않는다(대조 없이는 S3 표식 0이 「막혔다」와 「실행 기회가 없었다」를 구별하지 못한다). 매크로 표식 미생성(위험 사용자 프로필로 열기 모드까지), **VBA 표본(xlsm `Workbook_Open`·`Auto_Open`, docm `Document_Open`·`AutoOpen` — 표식 0, 대조 이미지 xlsm 실행, Calc ods 모듈 `Rem` 주석·`Option VBASupport` 없음, docm odt 유효 zip·Basic 0 / 대조 odt Basic 적재)**, 외부 링크 문서, 폭탄 입력, 암호 문서, 형식별 실변환. LibreOffice 메이저·마이너 버전이 바뀌면 잠금 키 경로를 새 `registry/main.xcd`에서 다시 확인한다(경로가 틀린 키는 오류 없이 무시된다).
스크립트 경로 대조 표(재측정 때마다 다시 돌린다 — docprev-s4 Security 실측, 2026-12-10). 위 vitest 대조 it과 별도로, 잠금 없는 이미지에서도 실행 기회가 생기지 않는지를 본다. 이 대조에서 표식이 0인 원인(숨김 로드는 OnLoad 계열 이벤트를 보내지 않음·변환 로드는 매크로 실행 모드를 주지 않음 — 추정)이 LibreOffice 업그레이드나 실행 모드 변경으로 바뀌면 `lockdown.xcd`가 단독 방어가 되므로, 업그레이드 회차에는 반드시 다시 돌려 결과를 운영 기록에 남긴다.
- 대조 이미지(로컬 전용, push 금지, 끝나면 삭제): 새 S4 계열 이미지로 `docker run`(`--network none`) → 컨테이너 안에서 공유 잠금 `/usr/lib/libreoffice/share/registry/zz-ohmyslack-lockdown.xcd` 삭제 + 사용자 프로필 틀을 위험 값(`MacroSecurityLevel=0`·`DisableMacrosExecution=false`·`BlockUntrustedRefererLinks=false`·Writer 링크 항상 갱신)으로 바꿈 → `docker commit`으로 `ohmyslack-docconv-sectest:unlocked`. (`docker build --network none`으로 로컬 digest를 FROM하면 BuildKit이 레지스트리에 메타데이터를 조회하므로 쓰지 않는다.)
- 실행: 운영과 같은 `docker run` 플래그(`preview-worker.ts` `dockerRunArgs`), 표식 = `/work/MARK_*` 파일 생성 또는 PDF 본문 표식 문자열. 표본·트리거(잠금 없는 대조 / 새 이미지 결과를 나란히 기록):
  1. fodt + 문서 Basic(파일 쓰기) — dom:load·load-finished·print·save-to·prepare-unload·unload 등 12개 이벤트, 변환 모드
  2. fodt + Java 공유 스크립트 HelloWorld — 같은 12개 이벤트, 변환 모드
  3. fodt + Python 공유 스크립트 — 같은 12개 이벤트, 변환 모드(제공자 설치 여부도 기록)
  4. fods + Basic 사용자 함수 셀(`=MARKF()`, 안에서 Java 제공자 호출) — 재계산
  5. fodt Basic→Java invoke — 「열기」 모드(`soffice --headless <파일>`, 25초 KILL)
  6. (폐기 2026-12-10) HTML `<script language=StarBasic>` 등 — HTML은 LibreOffice를 타지 않는다(`sanitize-html`, ADR-005 §7 D1). 정화 결과의 스크립트 0은 `preview-html-real.unit.test.ts`가 본다
- 판정: 새 이미지가 1–5행 모두 표식 0이어야 통과. 잠금 없는 대조에서 표식이 **처음으로 생기면**(실행 기회가 열림) 같은 표본의 새 이미지 표식 0이 잠금 효과의 양성 입증이 된다 — 그 결과를 TRD §6-1-2 (11)·THREAT_MODEL TM-ATT-07에 반영한다.

HTML 배경 이미지 잔여(S4-SEC-01) — **해당 경로 폐기로 해소**(2026-12-10): HTML은 더 이상 LibreOffice로 그리지 않으므로 `<body background="file://…">`가 컨테이너 안 이미지를 PNG에 그리는 경로가 없다(`preview.sh html` → 64, 정화기는 `background` 속성을 허용 목록에 두지 않음 — `preview-html-real.unit.test.ts` 「S4-SEC-01 해소」). Office·HWP 문서 안의 연결 이미지(파일 링크)는 같은 LibreOffice 경로라 **비밀 이미지 0 불변식**은 그대로 지킨다 — 공개 배포 패키지 파일 외에 서명·로고 원본·사내 이미지 등 비공개 이미지 파일을 `COPY`·`ADD`하지 않는다(Dockerfile에 파일을 더하는 변경은 리뷰 항목).

빌드 도구 요구(`ADD --checksum`): Dockerfile에 `# syntax=` 지시자를 두지 않는다 ★ — 두면 빌드 때 프런트엔드 이미지(`docker/dockerfile`)를 레지스트리에서 받아야 해 외부 의존·digest 고정·재현성 재검증이 늘어난다. 대신 데몬에 내장된 Dockerfile 프런트엔드를 쓰며, `ADD --checksum`은 Dockerfile 프런트엔드 **1.6.0(2023-06-13)**에서 stable이 됐다(Docker 문서 Dockerfile release notes 1.6.0). 내장 프런트엔드가 그보다 오래된 Docker면 `ADD` 줄에서 플래그 오류로 빌드가 바로 실패한다(검증을 건너뛰고 받는 경로 없음). 확인된 버전: Docker Engine 29.10.1 · buildx 0.39.0(2026-12-10, 로컬 build.sh EXIT 0). 운영 호스트 Docker 버전은 첫 빌드 때 `docker version`으로 기록한다.

대조 이미지 만드는 법: 스파이크 base Dockerfile(`docprev-spike` 워크트리 `dev/active/docprev-spike/docker/Dockerfile`, 잠금 없는 같은 LibreOffice 7.4.7)로 `docker build --target base -t ohmyslack-docconv-spike:20261209-base <그 폴더>` — 로컬 전용, push 금지.
