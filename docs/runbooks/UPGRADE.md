# 런북 — 코드 갱신 반영(업그레이드, S2 미리보기 포함)

> 운영 반영은 영환님이 직접 합니다. 이 문서는 접속 문자열 같은 **값을 담지 않습니다.** 운영 `.env`는 사람만 로드합니다(`BOOTSTRAP_OWNER.md` §0-4).
> 순서가 중요합니다: **마이그레이션 → 서버 재시작.** 서버는 기동 시 최신 마이그레이션이 적용됐는지 확인하고, 없으면 기동을 거부합니다
> (`startup_refused` / `schema_not_migrated` 로그 1줄 + 오류 문장에 마이그레이션 파일 이름, exit ≠ 0 — TRD §7, S2-SEC3-01).

## 절차

1. **DB 백업** — 승인된 shared-infra 백업 절차 그대로(`RESTORE_DRILL.md` 참고). 백업이 끝났는지 확인한 뒤 다음으로.
2. **적용 예정 확인** — `DATABASE_URL`을 로드한 셸에서:
   ```sh
   pnpm --filter @ohmyslack/server migrate --dry-run   # 예: S2는 0015_attachment_previews.sql 이 pending
   ```
3. **적용** — `pnpm --filter @ohmyslack/server migrate` → 마지막 줄 `MIGRATE OK applied=<n> total=<m>`. 실패(`MIGRATE FAILED <code>`)면 멈추고 원인부터.
4. **변환 이미지(S2 미리보기)** — `sh docker/docconv/build.sh` → **EXIT 0**(마지막 줄 digest = `PREVIEW_IMAGE_DIGEST`). EXIT ≠ 0이면 멈추고 `docker/docconv/README.md` 절차(EXIT 2 = `PREVIEW_IMAGE_DIGEST`를 읽지 못함 등). 이미지 정리(prune·rmi) 때 `ohmyslack-docconv:s2` 태그는 보존.
5. **Docker 소켓 대상 확인** — `ls -la /var/run/docker.sock` 이 의도한 데몬(Docker Desktop이면 `~/.docker/run/docker.sock`)을 가리키는지 확인. 아니면 미리보기만 503(기동은 계속).
6. **서버 재시작** — 운영 방식대로 재시작. 로그 첫 부분 `startup_refused`의 `error_code`로 구분:
   - `schema_not_migrated` → 2–3단계가 빠짐. migrate 후 다시 시작.
   - `schema_check_failed` → DB에 닿지 못함(Postgres 미가동 등, 오류 문장에 코드만). 연결 계열 오류면 서버가 `startup_db_wait` 1줄을 남기고 최대 60초(`SCHEMA_CHECK_RETRY_WINDOW_MS`) 재시도한 뒤 종료하고, 인증(28P01)·DB 없음(3D000)·권한 오류는 즉시 종료합니다.
   - LaunchAgent는 `KeepAlive`를 `SuccessfulExit=false`(비정상 종료 시 재시작)로, `ThrottleInterval`(예: 30초)을 두어 DB가 늦게 떠도 다시 기동되게 합니다 — 재시작마다 `startup_refused`가 1줄씩 남습니다.
7. **확인** — `curl -s http://127.0.0.1:<PORT>/api/healthz` → `{"status":"ok"}`, 그리고 앱에서 PDF 첨부 1건을 열어 미리보기 쪽이 보이는지 확인.

## 되돌리기

- 코드만 이전 커밋으로 되돌리고 재시작합니다. 추가형 마이그레이션(예: 0015)은 그대로 둡니다 — 이전 코드는 새 테이블을 쓰지 않습니다.
- 기동 확인은 「기대 이름이 장부에 있는가」만 보므로, 더 새 마이그레이션이 적용된 DB에서 이전 코드를 기동해도 거부하지 않습니다.
