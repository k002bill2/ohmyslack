import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { loadPreviewConfig } from '../../src/modules/attachments/preview-config.js';
import {
  attachmentPreviewResponseSchema,
  attachmentSnapshotSchema,
  PREVIEW_MAX_EDGE_PX,
  PREVIEW_SNAPSHOT_MAX_EDGE_PX,
  PREVIEW_SNAPSHOT_PAGE_HEIGHT_PX,
  PREVIEW_SNAPSHOT_PAGE_WIDTH_PX,
} from '../../src/shared.js';

/**
 * 좁은 화면 HTML 스냅샷 고정값(TRD §6-1-2 (8), ADR-005 §7 D1-a): preview.sh는 TS 상수를 읽지 못하므로 셸 안 쪽 크기·CSP 문자열이
 * shared 상수·계약과 같은지 여기서 대조한다(한쪽만 바뀌면 실패). 실변환은 preview-snapshot-real(PREVIEW_REAL=1).
 */
const script = (): Promise<string> => readFile(new URL('../../../../docker/docconv/preview.sh', import.meta.url), 'utf8');

describe('html-snap 고정값', () => {
  it('preview.sh @page 쪽 크기 = PREVIEW_SNAPSHOT_PAGE_WIDTH_PX × PREVIEW_SNAPSHOT_PAGE_HEIGHT_PX, 여백 0·배경 인쇄', async () => {
    const sh = await script();
    expect(sh).toContain(`@page{size:${PREVIEW_SNAPSHOT_PAGE_WIDTH_PX}px ${PREVIEW_SNAPSHOT_PAGE_HEIGHT_PX}px;margin:0}`);
    expect(sh).toContain('print-color-adjust:exact');
  });

  it('preview.sh는 렌더 직전 CSP meta(스크립트·외부 요청 0, 인라인 스타일·data: 이미지·글꼴만)를 정화기 고정 접두 바로 뒤에 넣고, 접두가 아니면 거부한다', async () => {
    const sh = await script();
    expect(sh).toContain(`<meta http-equiv=\\"Content-Security-Policy\\" content=\\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:\\">`);
    expect(sh).toMatch(/head -c 37 "\$IN"\)" = "<!doctype html>\$cs"/);
    expect(sh).toContain(`cs='<meta charset="utf-8">'`);
    expect(sh).toMatch(/else exit 65/);
    expect(sh).toContain('--no-sandbox');
    expect(sh).toContain('--user-data-dir=/work/prof');
  });

  it('스냅샷 쪽 긴 변 = 쪽 높이 × 1.5(DPR 1.5 → 1920×2700): preview.sh html-snap만 -scale-to PREVIEW_SNAPSHOT_MAX_EDGE_PX, 그 밖 필터는 PREVIEW_MAX_EDGE_PX', async () => {
    expect(PREVIEW_SNAPSHOT_MAX_EDGE_PX).toBe(PREVIEW_SNAPSHOT_PAGE_HEIGHT_PX * 1.5);
    expect((PREVIEW_SNAPSHOT_PAGE_WIDTH_PX * PREVIEW_SNAPSHOT_MAX_EDGE_PX) / PREVIEW_SNAPSHOT_PAGE_HEIGHT_PX).toBe(1920);
    const sh = await script();
    expect(sh).toMatch(new RegExp(`^edge=${PREVIEW_MAX_EDGE_PX}$`, 'm'));
    const snapBranch = sh.slice(sh.indexOf('if [ "$filter" = html-snap ]; then'), sh.indexOf('elif [ "$filter" != pdf ]; then'));
    expect(snapBranch).toMatch(new RegExp(`^  edge=${PREVIEW_SNAPSHOT_MAX_EDGE_PX}$`, 'm'));
    expect(sh.match(/-scale-to "\$edge"/g)).toHaveLength(3);
    expect(sh).not.toMatch(/-scale-to \d/);
  });

  it('shared 스키마: 스냅샷 쪽은 긴 변 ≤ PREVIEW_SNAPSHOT_MAX_EDGE_PX, PDF·Office 미리보기 쪽은 ≤ PREVIEW_MAX_EDGE_PX 그대로', () => {
    const ready = (width: number, height: number) => ({ status: 'ready', page_count: 1, truncated: false, pages: [{ page_no: 1, width, height }] });
    expect(attachmentSnapshotSchema.safeParse(ready(1920, PREVIEW_SNAPSHOT_MAX_EDGE_PX)).success).toBe(true);
    expect(attachmentSnapshotSchema.safeParse(ready(1920, PREVIEW_SNAPSHOT_MAX_EDGE_PX + 1)).success).toBe(false);
    expect(attachmentPreviewResponseSchema.safeParse({ status: 'rendered', snapshot: ready(1920, PREVIEW_SNAPSHOT_MAX_EDGE_PX) }).success).toBe(true);
    expect(attachmentPreviewResponseSchema.safeParse(ready(1920, PREVIEW_SNAPSHOT_MAX_EDGE_PX)).success).toBe(false);
    expect(attachmentPreviewResponseSchema.safeParse(ready(1131, PREVIEW_MAX_EDGE_PX)).success).toBe(true);
  });

  it('PREVIEW_HTML_SNAPSHOT_ENABLED: 기본 켬, false(대소문자·공백 무시)만 끔 — PREVIEW_ENABLED와 독립', () => {
    expect(loadPreviewConfig({}).snapshotEnabled).toBe(true);
    expect(loadPreviewConfig({ PREVIEW_HTML_SNAPSHOT_ENABLED: ' FALSE ' }).snapshotEnabled).toBe(false);
    expect(loadPreviewConfig({ PREVIEW_HTML_SNAPSHOT_ENABLED: '0' }).snapshotEnabled).toBe(true);
    expect(loadPreviewConfig({ PREVIEW_HTML_SNAPSHOT_ENABLED: 'false' }).enabled).toBe(true);
    expect(loadPreviewConfig({ PREVIEW_ENABLED: 'false' }).snapshotEnabled).toBe(true);
  });
});
