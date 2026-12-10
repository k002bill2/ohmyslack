import { tmpdir } from 'node:os';
import { isAbsolute } from 'node:path';
import { PREVIEW_DEADLINE_MS, PREVIEW_KILL_GRACE_MS } from '../../shared.js';

/**
 * 미리보기 변환 설정(정본: TRD §6-1-2 (3)·(4) R3.20, ADR-005 §6). 이미지는 태그가 아니라 고정 digest로만 참조한다.
 * digest = 실행 플랫폼 이미지 매니페스트(attestation index 아님, QA2 P2 — `build.sh`가 `--provenance=false --sbom=false`로 만든다).
 * 갱신: `sh docker/docconv/build.sh`가 상수와 다르면 비영 종료하며 새 값을 출력 → 사람이 운영 기록에 남기고 교체(SEC F-02, docker/docconv/README.md).
 */
export const PREVIEW_IMAGE_REPOSITORY = 'ohmyslack-docconv';
/**
 * S5 이미지(debian:bookworm-slim@sha256:e67eeead… + poppler-utils 22.12.0-2+deb12u3 + LibreOffice 4:7.4.7-1+deb12u14 writer·calc·impress
 * + fonts-noto-cjk 1:20220127+repack1-1 + 잠금 설정 lockdown.xcd + default-jre-headless 2:1.17-74·openjdk-17-jre-headless 17.0.21.1+2-1~deb12u1
 * ·libreoffice-java-common·ure-java + H2Orestart 0.9.0 공유 확장 + python3.11 3.11.2-6+deb12u9 HTML 정화기 sanitize_html.py — r2: svg 안전 부분집합·조각 참조·입력 8 MiB, fix1: CSS 재조립 차단·고정점 정화·raw text 끝 태그 정규화, fix2: data URL 본문 인코딩·주석 빈 치환)
 * + S6 chromium·chromium-common 156.0.8078.129-1~deb12u1(좁은 화면 HTML 스냅샷 `html-snap`, ADR-005 §7 D1-a), linux/arm64 매니페스트.
 * 고정 태그 :s6(docker/docconv/build.sh — S5 :s5는 운영 재기동 전까지 그대로 둔다). docprev-sharp: preview.sh html-snap 쪽 긴 변 2700(DPR 1.5)으로 재빌드 —
 * 이 값은 docprev-sharp 로컬 빌드(:s6-sharp-dev) digest(이전 :s6-dev sha256:ff60bdf0…) — 운영 반영 때 재확인.
 */
export const PREVIEW_IMAGE_DIGEST = 'sha256:fc14320245abae3d9a9d905af55306901331c68d0d9d9651014544d509c19ad1';
/** docker CLI 절대 경로 기본값(Docker Desktop for Mac이 설치하는 링크). PATH 탐색 0(SEC F-04). */
export const PREVIEW_DOCKER_BIN_DEFAULT = '/usr/local/bin/docker';
/** 시작 시 잔여 임시 디렉터리 정리 대상의 최소 경과 시간(진행 중 작업 최대 수명 = 실행 마감 + 2차 마감보다 넉넉히). */
export const PREVIEW_STALE_DIR_MS = 2 * (PREVIEW_DEADLINE_MS + PREVIEW_KILL_GRACE_MS);
/** 잔여 임시 디렉터리·컨테이너 주기 정리 간격(첨부 보존 스위퍼와 같은 5분, QA2 P3). 대상 나이 규칙은 PREVIEW_STALE_DIR_MS. */
export const PREVIEW_SWEEP_INTERVAL_MS = 5 * 60 * 1000;

const DIGEST = /^sha256:[0-9a-f]{64}$/;

export interface PreviewConfig {
  /** `PREVIEW_ENABLED=false`면 라우트는 남기되 항상 503 `preview_unavailable`(ADR-005 §6 롤백). */
  readonly enabled: boolean;
  /** `PREVIEW_HTML_SNAPSHOT_ENABLED=false`면 좁은 화면 HTML 스냅샷만 끈다(TRD §6-1-2 (8) — `rendered.snapshot` 생략·요청·쪽 503). 기본 true. */
  readonly snapshotEnabled: boolean;
  /** 절대 경로가 아니면 사용 불가로 본다(기동은 계속). */
  readonly dockerBin: string;
  /** `<저장소>@sha256:<digest>` 고정 참조. */
  readonly image: string;
  /** 임시 디렉터리를 만들 상위 디렉터리(기본 os.tmpdir()). */
  readonly tmpRoot: string;
}

export function previewImageRef(digest: string = PREVIEW_IMAGE_DIGEST): string {
  if (!DIGEST.test(digest)) throw new Error('미리보기 이미지 digest 형식 위반');
  return `${PREVIEW_IMAGE_REPOSITORY}@${digest}`;
}

/** env(PREVIEW_ENABLED·PREVIEW_HTML_SNAPSHOT_ENABLED·PREVIEW_DOCKER_BIN)로 기본값을 덮는다. 이미지 digest는 env로 바꾸지 않는다(코드 상수가 정본). */
export function loadPreviewConfig(env: Readonly<Record<string, string | undefined>>): PreviewConfig {
  const bin = (env['PREVIEW_DOCKER_BIN'] ?? '').trim();
  return Object.freeze({
    enabled: (env['PREVIEW_ENABLED'] ?? 'true').trim().toLowerCase() !== 'false',
    snapshotEnabled: (env['PREVIEW_HTML_SNAPSHOT_ENABLED'] ?? 'true').trim().toLowerCase() !== 'false',
    dockerBin: bin === '' ? PREVIEW_DOCKER_BIN_DEFAULT : bin,
    image: previewImageRef(),
    tmpRoot: tmpdir(),
  });
}

export function dockerBinUsable(config: PreviewConfig): boolean {
  return config.enabled && isAbsolute(config.dockerBin);
}
