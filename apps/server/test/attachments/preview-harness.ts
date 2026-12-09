import { randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { SESSION_COOKIE } from '../../src/modules/auth/routes.js';
import type { ConversionInput, ConversionResult, PreviewConverter } from '../../src/modules/attachments/preview-worker.js';
import type { Session } from '../auth/members-int-harness.js';
import { HOST, ORIGIN } from '../support/auth-app.js';
import type { TestSchema } from '../support/test-db.js';
import { png } from './att-harness.js';

/** 미리보기 int 공통: PDF 업로드(파일명 헤더)·미리보기 GET·가짜 변환기(각본 + 열림/닫힘 제어). */
export function uploadPdf(app: FastifyInstance, session: Session, conversationId: string, bytes: Buffer, name = 'report.pdf', type = 'application/pdf'): Promise<string> {
  return app
    .inject({
      method: 'POST',
      url: `/api/attachments?conversation_id=${conversationId}`,
      headers: {
        host: HOST,
        origin: ORIGIN,
        cookie: `${SESSION_COOKIE}=${session.token}`,
        'x-csrf-token': session.csrf,
        'content-type': type,
        'x-attachment-filename': encodeURIComponent(name),
      },
      payload: bytes,
    })
    .then((res) => {
      if (res.statusCode !== 201) throw new Error(`PDF 업로드 실패: ${res.statusCode} ${res.body}`);
      return res.json<{ attachment_id: string }>().attachment_id;
    });
}

export function getPreview(app: FastifyInstance, session: Session, id: string, suffix = ''): Promise<LightMyRequestResponse> {
  return app.inject({ method: 'GET', url: `/api/attachments/${id}/preview${suffix}`, headers: { host: HOST, origin: ORIGIN, cookie: `${SESSION_COOKIE}=${session.token}` } });
}

/** PDF 바이트 앞부분에 넣는 표지(가짜 변환기가 결과를 고른다). 업로드 판정은 %PDF- 매직만 본다. */
export function taggedPdf(tag: string): Buffer {
  return Buffer.from(`%PDF-1.4\n%${tag}\n${randomUUID()}\n%%EOF\n`, 'latin1');
}

export function readyPages(count: number, truncated = false): ConversionResult {
  return { kind: 'ready', truncated, pages: Array.from({ length: count }, (_, i) => ({ pageNo: i + 1, width: 1131, height: 1600, png: png(1131, 1600, 8 + i) })) };
}

export interface FakeConverter {
  readonly converter: PreviewConverter;
  readonly calls: ConversionInput[];
  /** 막아 둔 변환을 모두 풀어준다(이후 호출은 즉시). */
  open(): void;
  /** 다시 막는다. */
  close(): void;
}

/** tag → 결과. 막혀 있으면 open() 또는 마감 신호까지 기다린다(마감이면 timeout). */
export function fakeConverter(script: (tag: string) => ConversionResult, startOpen = false): FakeConverter {
  const calls: ConversionInput[] = [];
  let opened = startOpen;
  let waiters: (() => void)[] = [];
  const converter: PreviewConverter = async (input, signal) => {
    calls.push(input);
    const tag = /^%PDF-1\.4\n%([^\n]*)\n/.exec(input.bytes.toString('latin1'))?.[1] ?? '';
    if (!opened) {
      const aborted = await new Promise<boolean>((resolve) => {
        waiters.push(() => resolve(false));
        signal.addEventListener('abort', () => resolve(true), { once: true });
      });
      if (aborted) return { kind: 'timeout' };
    }
    if (signal.aborted) return { kind: 'timeout' };
    return script(tag);
  };
  return {
    converter,
    calls,
    open() {
      opened = true;
      const pending = waiters;
      waiters = [];
      for (const w of pending) w();
    },
    close() {
      opened = false;
    },
  };
}

/** 응답이 202가 아니게 될 때까지 재조회(작업 완료 대기). */
export async function settle(app: FastifyInstance, session: Session, id: string, limitMs = 5000): Promise<LightMyRequestResponse> {
  const until = Date.now() + limitMs;
  for (;;) {
    const res = await getPreview(app, session, id);
    if (res.statusCode !== 202 || Date.now() > until) return res;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

export async function previewRows(schema: TestSchema): Promise<{ previews: number; pages: number }> {
  const v = await schema.pool.query<{ n: string }>('SELECT count(*)::text AS n FROM attachment_previews');
  const p = await schema.pool.query<{ n: string }>('SELECT count(*)::text AS n FROM attachment_preview_pages');
  return { previews: Number(v.rows[0]?.n), pages: Number(p.rows[0]?.n) };
}
