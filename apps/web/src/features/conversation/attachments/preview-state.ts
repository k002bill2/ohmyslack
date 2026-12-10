import type { ActionFailure } from '../../../data/index.js';
import type { DOCUMENT_PREVIEW_COPY } from '../../../ui/copy.js';
import type { CsvTable } from './csv-parse.js';

/** 미리보기 불가 코드(UI_STATES §2-21-3 `data-code`) — 문구는 `DOCUMENT_PREVIEW_COPY.unavailable`(G-185·G-194)과 같은 키. */
export type UnavailableCode = keyof typeof DOCUMENT_PREVIEW_COPY.unavailable;

/** 서버 `ready` 페이지(TRD §6-1-2 (2) `pages[]`, camelCase는 shared 스키마 경계에서만 — B5). */
export interface PreviewPage {
  readonly pageNo: number;
  readonly width: number;
  readonly height: number;
}

export type PreviewContent =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'csv'; readonly table: CsvTable; readonly bytesTruncated: boolean }
  | { readonly kind: 'pages'; readonly pageCount: number; readonly truncated: boolean; readonly pages: readonly PreviewPage[] }
  /** 서버 정화 HTML(TRD §6-1-2 (7) `rendered`) — 본문은 `/render` sandbox iframe이 직접 받는다(JS로 받지 않음 — B7). `truncated` = 원본 앞 1 MiB만 정화. */
  | { readonly kind: 'html'; readonly truncated: boolean };

/** CMP-42 상태(`.doc-preview[data-state]` = `name`, UI_STATES §2-21-3). */
export type PreviewState =
  | { readonly name: 'loading' }
  | { readonly name: 'converting' }
  | { readonly name: 'ready' | 'partial'; readonly content: PreviewContent }
  | { readonly name: 'unavailable'; readonly code: UnavailableCode }
  | { readonly name: 'expired' }
  | { readonly name: 'busy' }
  | { readonly name: 'failed'; readonly failure: ActionFailure };
