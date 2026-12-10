import type pg from 'pg';
import { withTransaction } from '../../db/pool.js';

/**
 * 미리보기 캐시 저장소(pg, 정본: TRD §2 `attachment_previews`·`attachment_preview_pages`·`attachment_html_renders`, §6-1-2 (5)). `attachments` 모듈만 읽고 쓴다(B10).
 * 원본과 함께 지우는 SQL은 repo.ts(만료 CTE·메시지 삭제·안전망)에 있다. 모든 SQL은 파라미터 바인딩만 쓴다.
 */
export type CachedFailure = 'encrypted' | 'conversion_failed';

export interface PreviewPageMeta {
  readonly pageNo: number;
  readonly width: number;
  readonly height: number;
}

export type CachedPreview =
  | { readonly status: 'ready'; readonly pageCount: number; readonly truncated: boolean; readonly pages: readonly PreviewPageMeta[] }
  | { readonly status: 'failed'; readonly code: CachedFailure };

export type PreviewToSave =
  | { readonly status: 'ready'; readonly truncated: boolean; readonly pages: readonly (PreviewPageMeta & { readonly png: Buffer })[] }
  | { readonly status: 'failed'; readonly code: CachedFailure };

/** 정화 HTML 캐시(`attachment_html_renders`, 마이그레이션 0016 — TRD §6-1-2 (5)·(7)). 실패는 `conversion_failed`만. */
export type CachedHtml = { readonly status: 'ready'; readonly truncated: boolean; readonly byteSize: number } | { readonly status: 'failed'; readonly code: 'conversion_failed' };

export type HtmlToSave = { readonly status: 'ready'; readonly truncated: boolean; readonly html: Buffer } | { readonly status: 'failed'; readonly code: 'conversion_failed' };

export interface PreviewStore {
  get(attachmentId: string): Promise<CachedPreview | undefined>;
  /** 정화 HTML 상태(본문 제외). HTML 첨부는 `attachment_previews`(S4 PNG 잔여 행)를 읽지 않고 이것만 본다. */
  getHtml(attachmentId: string): Promise<CachedHtml | undefined>;
  /** `ready` 정화 HTML 본문. 없으면 undefined. */
  html(attachmentId: string): Promise<Buffer | undefined>;
  /** saveIfAlive와 같은 원본 생존 재확인 후에만 정화 결과 저장. */
  saveHtmlIfAlive(attachmentId: string, render: HtmlToSave, at: Date): Promise<boolean>;
  /** `ready` 미리보기의 페이지 PNG. 없으면 undefined. */
  page(attachmentId: string, pageNo: number): Promise<Buffer | undefined>;
  /**
   * 원본 생존 재확인 후에만 저장(변환·삭제 경합): `attachments` 행을 FOR UPDATE로 잡고 미삭제·미만료·바이트 존재일 때만 넣는다.
   * 저장했으면 true, 원본이 사라졌으면(결과 버림) false. 이미 행이 있으면 그대로 두고 true.
   */
  saveIfAlive(attachmentId: string, preview: PreviewToSave, at: Date): Promise<boolean>;
}

interface PreviewRow {
  status: 'ready' | 'failed';
  failure_code: CachedFailure | 'unsupported' | null;
  page_count: number | null;
  truncated: boolean;
}

async function get(pool: pg.Pool, attachmentId: string): Promise<CachedPreview | undefined> {
  const res = await pool.query<PreviewRow>('SELECT status, failure_code, page_count, truncated FROM attachment_previews WHERE attachment_id = $1', [attachmentId]);
  const row = res.rows[0];
  if (row === undefined) return undefined;
  if (row.status === 'failed') return { status: 'failed', code: row.failure_code === 'encrypted' ? 'encrypted' : 'conversion_failed' };
  const pages = await pool.query<{ page_no: number; width: number; height: number }>(
    'SELECT page_no, width, height FROM attachment_preview_pages WHERE attachment_id = $1 ORDER BY page_no',
    [attachmentId],
  );
  return {
    status: 'ready',
    pageCount: row.page_count ?? pages.rows.length,
    truncated: row.truncated,
    pages: pages.rows.map((p) => ({ pageNo: p.page_no, width: p.width, height: p.height })),
  };
}

const ALIVE_SQL = `SELECT a.id FROM attachments a
  WHERE a.id = $1 AND a.deleted_at IS NULL AND a.expires_at > $2
    AND EXISTS (SELECT 1 FROM attachment_blobs b WHERE b.attachment_id = a.id)
  FOR UPDATE OF a`;

async function saveIfAlive(pool: pg.Pool, attachmentId: string, preview: PreviewToSave, at: Date): Promise<boolean> {
  return withTransaction(pool, async (client) => {
    const alive = await client.query(ALIVE_SQL, [attachmentId, at]);
    if ((alive.rowCount ?? 0) === 0) return { commit: false, value: false };
    const ready = preview.status === 'ready';
    const inserted = await client.query(
      `INSERT INTO attachment_previews (attachment_id, status, failure_code, page_count, truncated, created_at)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (attachment_id) DO NOTHING`,
      [attachmentId, preview.status, ready ? null : preview.code, ready ? preview.pages.length : null, ready ? preview.truncated : false, at],
    );
    if (ready && (inserted.rowCount ?? 0) > 0) {
      for (const page of preview.pages) {
        await client.query(
          'INSERT INTO attachment_preview_pages (attachment_id, page_no, png, width, height, byte_size) VALUES ($1, $2, $3, $4, $5, $6)',
          [attachmentId, page.pageNo, page.png, page.width, page.height, page.png.length],
        );
      }
    }
    return { commit: true, value: true };
  });
}

async function getHtml(pool: pg.Pool, attachmentId: string): Promise<CachedHtml | undefined> {
  const res = await pool.query<{ status: 'ready' | 'failed'; truncated: boolean; byte_size: number | null }>(
    'SELECT status, truncated, byte_size FROM attachment_html_renders WHERE attachment_id = $1',
    [attachmentId],
  );
  const row = res.rows[0];
  if (row === undefined) return undefined;
  return row.status === 'failed' ? { status: 'failed', code: 'conversion_failed' } : { status: 'ready', truncated: row.truncated, byteSize: row.byte_size ?? 0 };
}

async function saveHtmlIfAlive(pool: pg.Pool, attachmentId: string, render: HtmlToSave, at: Date): Promise<boolean> {
  return withTransaction(pool, async (client) => {
    const alive = await client.query(ALIVE_SQL, [attachmentId, at]);
    if ((alive.rowCount ?? 0) === 0) return { commit: false, value: false };
    const ready = render.status === 'ready';
    await client.query(
      `INSERT INTO attachment_html_renders (attachment_id, status, failure_code, html, truncated, byte_size, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (attachment_id) DO NOTHING`,
      [attachmentId, render.status, ready ? null : render.code, ready ? render.html : null, ready ? render.truncated : false, ready ? render.html.length : null, at],
    );
    return { commit: true, value: true };
  });
}

export function createPgPreviewStore(pool: pg.Pool): PreviewStore {
  return {
    get: (attachmentId) => get(pool, attachmentId),
    getHtml: (attachmentId) => getHtml(pool, attachmentId),
    async html(attachmentId) {
      const res = await pool.query<{ html: Buffer }>("SELECT html FROM attachment_html_renders WHERE attachment_id = $1 AND status = 'ready'", [attachmentId]);
      return res.rows[0]?.html;
    },
    saveHtmlIfAlive: (attachmentId, render, at) => saveHtmlIfAlive(pool, attachmentId, render, at),
    async page(attachmentId, pageNo) {
      const res = await pool.query<{ png: Buffer }>(
        `SELECT p.png FROM attachment_preview_pages p JOIN attachment_previews v ON v.attachment_id = p.attachment_id
         WHERE p.attachment_id = $1 AND p.page_no = $2 AND v.status = 'ready'`,
        [attachmentId, pageNo],
      );
      return res.rows[0]?.png;
    },
    saveIfAlive: (attachmentId, preview, at) => saveIfAlive(pool, attachmentId, preview, at),
  };
}
