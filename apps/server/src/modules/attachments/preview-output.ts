import { PREVIEW_HTML_OUTPUT_MAX_BYTES, PREVIEW_MAX_EDGE_PX, PREVIEW_MAX_PAGES, PREVIEW_PAGE_MAX_BYTES } from '../../shared.js';

/**
 * 변환 컨테이너 출력 판정(정본: TRD §6-1-2 (3) R3.20, SEC F-01·F-10). 출력은 신뢰하지 않는다: stdout tar를 메모리에서만 읽고
 * 파일 시스템 경로로 열지 않는다(링크 추종·FIFO 대기 0). 규칙 위반이 하나라도 있으면 작업 전체 `conversion_failed`.
 */
export interface PreviewPage {
  readonly pageNo: number;
  readonly png: Buffer;
  readonly width: number;
  readonly height: number;
}

export type ParsedOutput =
  | { readonly kind: 'ready'; readonly pages: readonly PreviewPage[]; readonly truncated: boolean }
  | { readonly kind: 'failed'; readonly code: 'encrypted' | 'conversion_failed' };

const BLOCK = 512;
const PAGE_NAME = /^p-(\d{1,2})\.png$/;
/** 컨테이너가 쓰는 보고 항목(`pdf=`·`pages=`·`encrypted=` 세 줄). 이름 규칙의 유일한 예외 — 일반 파일·크기 상한. */
export const PREVIEW_INFO_ENTRY = 'info';
const INFO_MAX_BYTES = 256;
const INFO_LINES = /^pdf=([01])\npages=([^\n]*)\nencrypted=([01])\n$/;
/** 보고 Pages 문자열 형식(10진 정수만, 앞자리 0·부호·공백 없음). 자릿수 상한은 Number 정밀도 보호용. */
const PAGES_RAW = /^(?:0|[1-9]\d{0,8})$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const FAILED: ParsedOutput = Object.freeze({ kind: 'failed', code: 'conversion_failed' });

class OutputViolation extends Error {
  override readonly name = 'OutputViolation';
}

function violation(): never {
  throw new OutputViolation('output_violation');
}

function cString(header: Buffer, start: number, length: number): string {
  const field = header.subarray(start, start + length);
  const end = field.indexOf(0);
  return field.subarray(0, end === -1 ? length : end).toString('latin1');
}

function octal(header: Buffer, start: number, length: number): number {
  const text = cString(header, start, length).trim();
  if (!/^[0-7]{1,11}$/.test(text)) violation();
  return Number.parseInt(text, 8);
}

function checksumOk(header: Buffer): boolean {
  let sum = 0;
  for (let i = 0; i < BLOCK; i += 1) sum += i >= 148 && i < 156 ? 0x20 : (header[i] ?? 0);
  return octal(header, 148, 8) === sum;
}

/** ustar 항목 목록. 일반 파일(typeflag '0'·NUL)만, 접두사(prefix) 없음, 체크섬 일치, 끝 블록 필수. 항목 크기 상한 기본 = 페이지 PNG 상한. */
export function readTarEntries(tar: Buffer, maxEntries: number, maxEntryBytes: number = PREVIEW_PAGE_MAX_BYTES): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let offset = 0;
  for (;;) {
    if (offset + BLOCK > tar.length) violation();
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((b) => b === 0)) return entries;
    if (!checksumOk(header)) violation();
    const magic = header.subarray(257, 262).toString('latin1');
    if (magic !== 'ustar') violation();
    const type = header[156];
    if (type !== 0x30 && type !== 0) violation();
    if (cString(header, 345, 155) !== '') violation();
    const name = cString(header, 0, 100);
    const size = octal(header, 124, 12);
    if (size > maxEntryBytes || entries.has(name) || entries.size >= maxEntries) violation();
    const start = offset + BLOCK;
    if (start + size > tar.length) violation();
    entries.set(name, tar.subarray(start, start + size));
    offset = start + Math.ceil(size / BLOCK) * BLOCK;
  }
}

/** PNG 서명 + 첫 청크 IHDR(길이 13) 폭·높이 1..maxEdge(기본 PREVIEW_MAX_EDGE_PX, 스냅샷은 PREVIEW_SNAPSHOT_MAX_EDGE_PX). 서명만으로 통과하지 않는다. */
export function pngSize(png: Buffer, maxEdge: number = PREVIEW_MAX_EDGE_PX): { width: number; height: number } | undefined {
  if (png.length < 33 || !png.subarray(0, 8).equals(PNG_SIGNATURE)) return undefined;
  if (png.readUInt32BE(8) !== 13 || png.subarray(12, 16).toString('latin1') !== 'IHDR') return undefined;
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const fits = (v: number): boolean => v >= 1 && v <= maxEdge;
  return fits(width) && fits(height) ? { width, height } : undefined;
}

interface Info {
  readonly pdf: boolean;
  readonly pagesRaw: string;
  readonly encrypted: boolean;
}

function parseInfo(raw: Buffer | undefined): Info {
  if (raw === undefined || raw.length > INFO_MAX_BYTES) violation();
  const match = INFO_LINES.exec(raw.toString('latin1'));
  if (match === null) violation();
  return { pdf: match[1] === '1', pagesRaw: match[2] ?? '', encrypted: match[3] === '1' };
}

function pagesOf(entries: ReadonlyMap<string, Buffer>, maxEdge: number): PreviewPage[] {
  const pages: PreviewPage[] = [];
  for (const [name, png] of entries) {
    if (name === PREVIEW_INFO_ENTRY) continue;
    const match = PAGE_NAME.exec(name);
    if (match === null) violation();
    const size = pngSize(png, maxEdge);
    if (size === undefined) violation();
    pages.push({ pageNo: Number(match[1]), png: Buffer.from(png), ...size });
  }
  pages.sort((a, b) => a.pageNo - b.pageNo);
  // 쪽 번호는 1부터 빈틈없이(p-1..p-k). 0·중복·건너뜀(같은 번호의 01/1 표기 포함)은 위반이다.
  if (pages.some((page, index) => page.pageNo !== index + 1)) violation();
  return pages;
}

/**
 * 성공 판정(TRD §6-1-2 (3)): 종료 코드가 아니라 PDF 존재 + 보고 Pages > 0. 보고 Pages는 신뢰하지 않는다 —
 * 정수가 아니거나 1 미만이면 실패, `page_count` = 받은 유효 PNG 수, `truncated` = 보고 Pages > 받은 수.
 * `maxEdge` = 쪽 PNG 폭·높이 상한(기본 `PREVIEW_MAX_EDGE_PX` — `html-snap`만 `PREVIEW_SNAPSHOT_MAX_EDGE_PX`, preview-worker가 필터로 정한다).
 */
export function parseConverterOutput(tar: Buffer, maxEdge: number = PREVIEW_MAX_EDGE_PX): ParsedOutput {
  try {
    const entries = readTarEntries(tar, PREVIEW_MAX_PAGES + 1);
    const info = parseInfo(entries.get(PREVIEW_INFO_ENTRY));
    if (info.encrypted) return { kind: 'failed', code: 'encrypted' };
    if (!info.pdf || !PAGES_RAW.test(info.pagesRaw)) return FAILED;
    const reported = Number(info.pagesRaw);
    if (reported < 1) return FAILED;
    const pages = pagesOf(entries, maxEdge);
    if (pages.length === 0) return FAILED;
    return { kind: 'ready', pages, truncated: reported > pages.length };
  } catch (error) {
    if (error instanceof OutputViolation) return FAILED;
    throw error;
  }
}

/** 정화 HTML 출력(`preview.sh sanitize-html`): `info`(`html=1` 한 줄) + `index.html`(UTF-8). 잘린 입력은 정화기가 거부한다(출력 없음 → 실패). */
export type ParsedHtmlOutput =
  | { readonly kind: 'html'; readonly html: Buffer }
  | { readonly kind: 'failed'; readonly code: 'conversion_failed' };

export const PREVIEW_HTML_ENTRY = 'index.html';
const HTML_INFO_LINES = /^html=1\n$/;
const HTML_FAILED: ParsedHtmlOutput = Object.freeze({ kind: 'failed', code: 'conversion_failed' });

/**
 * 정화 컨테이너 출력 판정(TRD §6-1-2 (7)): 항목은 정확히 `info`·`index.html` 두 개, `index.html` ≤ `PREVIEW_HTML_OUTPUT_MAX_BYTES`·유효 UTF-8.
 * 서버는 HTML을 파싱하지 않는다 — 바이트 상한·UTF-8 유효성만 보고 그대로 저장한다(정화는 컨테이너 몫, 응답은 sandbox CSP로 이중 차단).
 */
export function parseSanitizerOutput(tar: Buffer): ParsedHtmlOutput {
  try {
    const entries = readTarEntries(tar, 2, PREVIEW_HTML_OUTPUT_MAX_BYTES);
    const info = entries.get(PREVIEW_INFO_ENTRY);
    const html = entries.get(PREVIEW_HTML_ENTRY);
    if (entries.size !== 2 || info === undefined || html === undefined || info.length > INFO_MAX_BYTES) return HTML_FAILED;
    if (!HTML_INFO_LINES.test(info.toString('latin1')) || html.length === 0) return HTML_FAILED;
    new TextDecoder('utf-8', { fatal: true }).decode(html);
    return { kind: 'html', html: Buffer.from(html) };
  } catch (error) {
    if (error instanceof OutputViolation || error instanceof TypeError) return HTML_FAILED;
    throw error;
  }
}
