# 런북 — 코드 갱신 반영(업그레이드, S2·S3·S4·S5·S6 미리보기 포함)

> 운영 반영은 영환님이 직접 합니다. 이 문서는 접속 문자열 같은 **값을 담지 않습니다.** 운영 `.env`는 사람만 로드합니다(`BOOTSTRAP_OWNER.md` §0-4).
> 순서가 중요합니다: **마이그레이션 → 서버 재시작.** 서버는 기동 시 최신 마이그레이션이 적용됐는지 확인하고, 없으면 기동을 거부합니다
> (`startup_refused` / `schema_not_migrated` 로그 1줄 + 오류 문장에 마이그레이션 파일 이름, exit ≠ 0 — TRD §7, S2-SEC3-01).

## 절차

1. **DB 백업** — 승인된 shared-infra 백업 절차 그대로(`RESTORE_DRILL.md` 참고). 백업이 끝났는지 확인한 뒤 다음으로.
2. **적용 예정 확인** — `DATABASE_URL`을 로드한 셸에서:
   ```sh
   pnpm --filter @ohmyslack/server migrate --dry-run   # 예: S2는 0015_attachment_previews.sql 이 pending, S3·S4는 새 마이그레이션 없음(pending 0), S5는 0016_attachment_html_renders.sql, S6은 0017_attachment_html_snapshots.sql 이 pending
   ```
3. **적용** — `pnpm --filter @ohmyslack/server migrate` → 마지막 줄 `MIGRATE OK applied=<n> total=<m>`. 실패(`MIGRATE FAILED <code>`)면 멈추고 원인부터.
4. **변환 이미지(S2 PDF · S3 Office · S4 HWP · S5 HTML 정화 · S6 좁은 화면 HTML 스냅샷 미리보기)** — 운영 호스트(서버와 같은 Docker 데몬)에서 `sh docker/docconv/build.sh` → **EXIT 0**(마지막 줄 digest = `apps/server/src/modules/attachments/preview-config.ts`의 `PREVIEW_IMAGE_DIGEST`). EXIT ≠ 0이면 멈추고 `docker/docconv/README.md` 절차(EXIT 2 = `PREVIEW_IMAGE_DIGEST`를 읽지 못함 등). S3 이미지(LibreOffice 7.4.7·Noto CJK)는 디스크 ≈967 MB(콘텐츠 281 MB), 캐시 없는 첫 빌드 ≈45초·캐시 있는 재빌드 ≈1초(2026-12-10 arm64 실측 — 운영 호스트에서 다시 기록). 고정 태그는 `ohmyslack-docconv:s3` — 이미지 정리(prune·rmi) 때 보존. `ohmyslack-docconv:s2`는 S3 서버로 재시작(6단계)·확인(7단계)을 마칠 때까지 지우지 않는다(그 전 운영 서버가 S2 digest를 참조). 패키지 리비전이 미러에서 빠져 `apt-get install`이 실패하면 멈추고 README 「재측정」 절차.
   - **S4(HWP — S4의 HTML PNG 렌더는 S5에서 폐기)** — 이미지에 JRE(Debian 리비전 고정)와 H2Orestart 0.9.0(`ADD --checksum=sha256:…` — 내려받은 `.oxt`의 sha256이 다르면 빌드가 실패한다, 의도한 정지)이 더해진다. 디스크 1.25 GB / 콘텐츠 353 MB(2026-12-10 arm64 실측 — 운영 호스트에서 다시 기록). 빌드 중 GitHub 릴리스 자산을 한 번 내려받으므로 운영 호스트에 외부 HTTPS가 필요하다(변환 컨테이너 실행은 여전히 `--network none`). 고정 태그는 `ohmyslack-docconv:s4` — 이미지 정리 때 보존. **`ohmyslack-docconv:s3`는 S4 서버 재시작(6단계)·확인(7단계)이 정상으로 끝날 때까지 지우지 않는다**(그 전 운영 서버와 롤백 대상이 S3 digest를 참조) — 지울 시점은 사람이 판단. **마이그레이션 없음**(2–3단계는 pending 0 확인만).
   - **S5(HTML 정화 렌더 — ADR-005 §7 D1 원안 복귀)** — 순서: **2–3단계 `migrate`로 `0016_attachment_html_renders.sql` 먼저 적용**(추가형 테이블 1개 — 새 서버는 0016이 없으면 `schema_not_migrated`로 기동 거부) → 이 단계 `sh docker/docconv/build.sh`(S4 이미지 + python3.11 계층(Debian 리비전 고정) + HTML 정화기 `sanitize_html.py`, 고정 태그 `ohmyslack-docconv:s5`, 마지막 줄 digest = `PREVIEW_IMAGE_DIGEST`·EXIT 0 — 크기는 운영 호스트에서 기록) → 6단계 서버 재시작. **`ohmyslack-docconv:s4`는 S5 서버 재시작·확인(7단계)이 정상으로 끝날 때까지 지우지 않는다**(롤백 대상인 S4 코드가 S4 digest를 참조) — 지울 시점은 사람이 판단. S4가 만든 HTML PNG 캐시 행(`attachment_previews`)은 S5 서버가 읽지 않고 원본과 함께 지워진다(DB 작업 0).
   - **S6(좁은 화면 HTML 「전체 보기」 — 헤드리스 Chromium 페이지 PNG, ADR-005 §7 D1-a)** — 순서:
     1. **2–3단계 `migrate`로 `0017_attachment_html_snapshots.sql` 먼저 적용**(추가형 테이블 2개 `attachment_html_snapshots`·`attachment_html_snapshot_pages`). 새 서버의 `REQUIRED_MIGRATION`이 0017이라 빠뜨리면 `schema_not_migrated`로 기동을 거부한다.
     2. 이 단계 `sh docker/docconv/build.sh` — S5 이미지 + `chromium`·`chromium-common`(Debian 보안 리비전 고정), 고정 태그 `ohmyslack-docconv:s6`. **EXIT 0이고 마지막 줄 digest = `PREVIEW_IMAGE_DIGEST`**인지 대조한다. 저장소 상수는 구현 레인 로컬 빌드(`:s6-dev`) 값이라 운영 호스트 빌드가 다를 수 있다 — EXIT 1(`:candidate`에 남김)이면 멈추고, 상수를 바꾸는 커밋과 리뷰를 먼저 거친다(그대로 재시작하면 모든 형식의 미리보기가 503). 이미지가 S5보다 약 0.9 GB 크다(로컬 실측 2.18 GB — 운영 호스트에서 다시 기록).
     3. **`ohmyslack-docconv:s5`는 S6 서버 재시작·확인(7단계)이 정상으로 끝날 때까지 지우지 않는다**(롤백 대상 S5 코드가 S5 digest를 참조) — 지울 시점은 사람이 판단.
     4. 6단계 서버 재시작. 스냅샷만 끄려면 env `PREVIEW_HTML_SNAPSHOT_ENABLED=false`(아래 「되돌리기」).
5. **Docker 소켓 대상 확인** — `ls -la /var/run/docker.sock` 이 의도한 데몬(Docker Desktop이면 `~/.docker/run/docker.sock`)을 가리키는지 확인. 아니면 미리보기만 503(기동은 계속).
6. **서버 재시작** — 운영 방식대로 재시작. 로그 첫 부분 `startup_refused`의 `error_code`로 구분:
   - `schema_not_migrated` → 2–3단계가 빠짐. migrate 후 다시 시작.
   - `schema_check_failed` → DB에 닿지 못함(Postgres 미가동 등, 오류 문장에 코드만). 연결 계열 오류면 서버가 `startup_db_wait` 1줄을 남기고 최대 60초(`SCHEMA_CHECK_RETRY_WINDOW_MS`) 재시도한 뒤 종료하고, 인증(28P01)·DB 없음(3D000)·권한 오류는 즉시 종료합니다. `startup_db_wait`의 `error_code`는 소켓·DNS 코드·SQLSTATE 08xxx·57P0x 외에 `db_pool_timeout`(연결 시간 초과)·`connection_lost`(연결 끊김)일 수 있고, 그 밖의 code 없는 오류(SSL 미지원 등 설정 오류)는 재시도 없이 `schema_check_failed`(`unknown`)로 즉시 종료합니다.
   - LaunchAgent는 `KeepAlive`를 `SuccessfulExit=false`(비정상 종료 시 재시작)로, `ThrottleInterval`(예: 30초)을 두어 DB가 늦게 떠도 다시 기동되게 합니다 — 재시작마다 `startup_refused`가 1줄씩 남습니다.
7. **확인** — `curl -s http://127.0.0.1:<PORT>/api/healthz` → `{"status":"ok"}`, 그리고 앱에서 PDF 첨부 1건과 Office 첨부(docx·xlsx·pptx 중) 1건을 열어 미리보기 쪽이 보이는지(한글 깨짐 0) 확인. S4 반영이면 한글(hwp 또는 hwpx) 첨부 1건도 연다. S5 반영이면 HTML 첨부 1건을 열어 「미리보기」가 페이지 이미지가 아니라 문서 화면(정화 HTML iframe — flex·grid 배치가 겹치지 않음)으로 보이고 「원문」(태그 그대로) 전환이 되는지, 8MB를 넘는 HTML이 있으면 「원문」으로 열리고 「미리보기」가 크기 안내를 보이는지 확인. `/api/attachments/<id>/render`를 브라우저 주소창에 직접 열면 404여야 한다(같은 출처 iframe 요청만 200). S6 반영이면 폭 390(휴대폰 또는 브라우저 창을 좁힘)에서 HTML 첨부 1건을 열어 「보기 크기」에 「실제 크기」(기본)·「전체 보기」가 보이는지, 「전체 보기」를 누르면 준비 중 안내 뒤 「페이지 1 / N」 쪽 이미지가 보이는지 확인. 넓은 창(본문 폭 1280 이상)에서는 「보기 크기」가 없어야 한다(스냅샷 작업 0).

## 되돌리기

- 코드만 이전 커밋으로 되돌리고 재시작합니다. 추가형 마이그레이션(예: 0015)은 그대로 둡니다 — 이전 코드는 새 테이블을 쓰지 않습니다.
- S3 → S2로 되돌리면 이전 코드의 `PREVIEW_IMAGE_DIGEST`(S2)가 `:s2` 이미지를 참조하므로 그 태그가 남아 있어야 합니다. 이미 만든 Office 미리보기 캐시(`attachment_previews`)는 S2 코드에서 `unsupported`로 계산돼 보이지 않을 뿐 남습니다(원본과 함께 보존 스위퍼가 지움). 미리보기만 끄려면 `PREVIEW_ENABLED=false`.
- S4 → S3로 되돌리면 이전 커밋 서버(그 코드의 `PREVIEW_IMAGE_DIGEST` = S3 digest)로 재시작합니다 — `:s3` 태그가 남아 있어야 합니다(`--pull never`라 태그가 없으면 이미지를 찾지 못해 미리보기만 503). 마이그레이션은 없으므로 DB 작업 0. 이미 만든 HWP·HTML 미리보기 캐시는 S3 코드에서 `unsupported`로 계산돼 보이지 않을 뿐 남습니다(원본과 함께 보존 스위퍼가 지움).
- S5 → S4로 되돌리면 이전 커밋 서버(그 코드의 `PREVIEW_IMAGE_DIGEST` = S4 digest)로 재시작합니다 — `:s4` 태그가 남아 있어야 합니다. `0016`은 추가형이라 그대로 둡니다(DB 롤백 없음 — S4 코드는 `attachment_html_renders`를 읽지 않음). HTML은 S4 코드에서 다시 LibreOffice PNG(현대 CSS 깨짐)로 그려지고, S4 시절 HTML PNG 캐시 행이 남아 있으면 그것이 보입니다. **보존 공백 주의:** S4 코드의 만료·메시지 삭제·안전망은 `attachment_html_renders`를 지우지 않으므로(그 테이블을 모름), 롤백 기간에 만료·삭제된 원본의 정화 HTML이 남습니다(FK CASCADE는 `attachments` 행 자체가 지워질 때만). S5로 다시 올리면 안전망 단계가 지웁니다. S4에 오래 머물러야 하면 정리는 운영 DB 작업이라 사람이 승인 후 `TRUNCATE attachment_html_renders`로 합니다(정화 결과는 다음 S5 요청 때 다시 만들어짐). HTML 미리보기만 당장 끄려면 코드 롤백 대신 `PREVIEW_ENABLED=false`(킬 스위치 — 모든 형식의 `/preview`·`/preview/pages`·`/render`가 503, 다운로드는 그대로).
- S6 → S5로 되돌리면 이전 커밋 서버(그 코드의 `PREVIEW_IMAGE_DIGEST` = S5 digest)로 재시작합니다 — `:s5` 태그가 남아 있어야 합니다. `0017`은 추가형이라 그대로 둡니다(DB 롤백 없음 — S5 코드는 스냅샷 테이블을 읽지 않음). 좁은 화면 HTML은 「실제 크기」(정화 iframe)만 남습니다. **보존 공백 주의:** S5 코드의 만료·메시지 삭제·안전망은 `attachment_html_snapshots`·`attachment_html_snapshot_pages`를 지우지 않으므로(그 테이블을 모름), 롤백 기간에 만료·삭제된 원본의 스냅샷 PNG가 남습니다(FK CASCADE는 `attachments` 행 자체가 지워질 때만). S6으로 다시 올리면 안전망 단계가 지웁니다. S5에 오래 머물러야 하면 정리는 운영 DB 작업이라 사람이 승인 후 `TRUNCATE attachment_html_snapshots CASCADE`로 합니다(쪽 테이블도 함께 — 스냅샷은 다음 좁은 화면 열기 때 다시 만들어짐). **코드 롤백 없이 스냅샷만 끄기(킬 스위치):** env `PREVIEW_HTML_SNAPSHOT_ENABLED=false` 후 재시작 — `rendered.snapshot` 필드 생략(웹은 「보기 크기」를 그리지 않음)·`POST …/preview/snapshot` 503·HTML 쪽 503, 「실제 크기」(`/render`)와 다른 형식은 그대로. 이미지는 S6 그대로라 다른 필터 영향은 없습니다.
- 기동 확인은 「기대 이름이 장부에 있는가」만 보므로, 더 새 마이그레이션이 적용된 DB에서 이전 코드를 기동해도 거부하지 않습니다.
