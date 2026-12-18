import { ATTACHMENT_TEXT_EXTENSIONS, ATTACHMENT_TEXT_MIMES, DOC_ZIP_EOCD_SCAN_BYTES, type AttachmentFileMime } from '../../shared.js';
import { checkDeadline, DocSniffError, reject, type ReadMeter, type SniffBudget } from './doc-budget.js';
import { listOle, readOleStreamPrefix, rootChildren, type OleListing } from './ole-list.js';
import { MEDIA_SNIFFERS, type Sniffed } from './sniff.js';
import { listZip, readStoredPrefix, storedData, type ZipEntry, type ZipListing } from './zip-list.js';

/**
 * 문서·텍스트 판정 공통 진입점(정본: TRD §6-1-1 (1)·(3)·(4), B10). 이진 판정기 13종(미디어 4 + 문서 9)을 모두 돌려
 * **정확히 하나**만 일치해야 한다(폴리글랏 차단). 0개면 텍스트 판정(UTF-8·NUL 0·확장자 — shared `ATTACHMENT_TEXT_EXTENSIONS` 표).
 * 압축 해제·XML 파싱·변환은 0 — ZIP·OLE는 목록과 고정 길이 두 곳만 읽는다.
 */
export type DocMatch =
  | { readonly kind: 'media'; readonly media: Sniffed }
  | {
      readonly kind: 'file';
      readonly mime: AttachmentFileMime;
      /** 허용 확장자(소문자). 첫 번째가 정규형. */
      readonly extensions: readonly string[];
      readonly hasMacros: boolean;
      /** 매크로 OOXML이 x 확장자로 오면 macro_extension_mismatch(TRD §3). */
      readonly macroOoxml: boolean;
    };

type FileMatch = Extract<DocMatch, { kind: 'file' }>;

const file = (mime: AttachmentFileMime, extensions: readonly string[], hasMacros: boolean, macroOoxml = false): FileMatch => ({
  kind: 'file',
  mime,
  extensions,
  hasMacros,
  macroOoxml,
});

const PDF_MAGIC = Buffer.from('%PDF-', 'latin1');
const EOCD_SIG = Buffer.from([0x50, 0x4b, 0x05, 0x06]);

function matchPdf(b: Buffer): FileMatch | undefined {
  if (b.length < PDF_MAGIC.length || !b.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) return undefined;
  // PDF + ZIP 이중 해석 차단: 끝 65,557바이트 안에 EOCD 서명이 있으면 415.
  if (b.subarray(Math.max(0, b.length - DOC_ZIP_EOCD_SCAN_BYTES)).includes(EOCD_SIG)) throw reject('pdf_zip_polyglot');
  return file('application/pdf', ['pdf'], false);
}

interface OoxmlKind {
  readonly part: string;
  readonly mime: AttachmentFileMime;
  readonly macroMime: AttachmentFileMime;
  readonly ext: string;
}

const OOXML: readonly OoxmlKind[] = [
  {
    part: 'word/document.xml',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    macroMime: 'application/vnd.ms-word.document.macroEnabled.12',
    ext: 'doc',
  },
  {
    part: 'xl/workbook.xml',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    macroMime: 'application/vnd.ms-excel.sheet.macroEnabled.12',
    ext: 'xls',
  },
  {
    part: 'ppt/presentation.xml',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    macroMime: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12',
    ext: 'ppt',
  },
];

const HWPX_MIMETYPE = 'application/hwp+zip';

export function ooxmlHasMacros(names: readonly string[]): boolean {
  return names.some((n) => n.toLowerCase().endsWith('vbaproject.bin') || n.toLowerCase().startsWith('xl/macrosheets/'));
}

/** 내용(무압축 ZIP·OLE 목록)까지 보는 내장 개체 수 상한(서로 다른 데이터 범위 기준). 초과분은 이름 규칙만(TRD §6-1-1 (3) 「내장 개체」). */
export const DOC_EMBEDDED_INSPECT_MAX = 64;
/**
 * 내장 개체 내용 검사에서 목록 판정기가 읽는 누적 바이트 상한(스캔 창 + 선언 CD + OLE 섹터). 닿으면 남은 내장은 이름 규칙만.
 * 정상 내장 xlsx는 스캔 창 ≤ 64 KiB + CD 수 KB라 64개 × 약 66 KiB ≈ 4.2 MiB로 개수 상한이 먼저 걸린다.
 * 최대 CD(2 MiB) 내장은 4개째에서 닿는다 — 초과분은 마지막 한 개의 최대 읽기량까지(TRD §6-1-1 (3)).
 */
export const DOC_EMBEDDED_INSPECT_MAX_BYTES = 8 * 1024 * 1024;
const EMBEDDED_MACRO_EXTENSIONS: ReadonlySet<string> = new Set(['xlsm', 'xltm', 'xlam', 'xlsb', 'docm', 'dotm', 'pptm', 'potm', 'ppsm', 'ppam']);

const isEmbedded = (name: string): boolean => name.toLowerCase().includes('/embeddings/') && !name.endsWith('/');
const extensionOf = (name: string): string => {
  const base = name.slice(name.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot === -1 ? '' : base.slice(dot + 1).toLowerCase();
};

/**
 * 내장 개체 하나의 목록(깊이 1 — 그 안의 내장은 보지 않음). ZIP이면 OOXML 매크로 이름, OLE면 매크로 저장소.
 * 손상·암호화 등 판정기 거부는 「감지 안 함」(바깥 판정 불변). 벽시계 마감만 그대로 던진다.
 */
function innerHasMacros(data: Buffer, budget: SniffBudget): boolean {
  try {
    const zip = listZip(data, budget);
    if (zip !== undefined) return ooxmlHasMacros(zip.entries.map((e) => e.name));
    const ole = listOle(data, budget);
    return ole !== undefined && oleHasMacroStorage(ole);
  } catch (err) {
    if (err instanceof DocSniffError && err.reason !== 'sniff_deadline') return false;
    throw err;
  }
}

/** 내장 개체 검사 결과와 비용 계측(inspected = 목록 판정기에 넘긴 서로 다른 데이터 범위 수, readBytes = 누적 읽기 바이트). */
export interface EmbeddedScan {
  readonly macros: boolean;
  readonly inspected: number;
  readonly readBytes: number;
}

/** 같은 데이터 범위(별칭 CD 레코드·다른 로컬 헤더가 같은 데이터를 가리킴)는 한 번만 본다. */
function distinctStored(b: Buffer, entries: readonly ZipEntry[]): Buffer[] {
  const seen = new Set<string>();
  return entries.flatMap((e) => {
    const data = e.method === 0 ? storedData(b, e) : undefined;
    if (data === undefined) return [];
    const key = `${data.byteOffset - b.byteOffset}:${data.length}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [data];
  });
}

/**
 * OOXML `*\/embeddings/*` 엔트리의 매크로(TRD §6-1-1 (3)): 이름이 매크로 형식 확장자면 압축 여부 무관 감지,
 * 무압축 엔트리는 서로 다른 데이터 범위 앞 DOC_EMBEDDED_INSPECT_MAX개까지, 누적 읽기 DOC_EMBEDDED_INSPECT_MAX_BYTES에 닿기 전까지 목록 검사.
 * 압축 엔트리 내용은 보지 않는다(압축 해제 0).
 */
export function scanEmbedded(b: Buffer, entries: readonly ZipEntry[], budget: SniffBudget): EmbeddedScan {
  const embedded = entries.filter((e) => isEmbedded(e.name));
  if (embedded.some((e) => EMBEDDED_MACRO_EXTENSIONS.has(extensionOf(e.name)))) return { macros: true, inspected: 0, readBytes: 0 };
  // 바깥 목록 읽기와 분리된 계측(같은 벽시계 마감 공유).
  const meter: ReadMeter = { bytes: 0 };
  const inner: SniffBudget = { now: budget.now, deadline: budget.deadline, meter };
  let inspected = 0;
  for (const data of distinctStored(b, embedded)) {
    if (inspected >= DOC_EMBEDDED_INSPECT_MAX || meter.bytes >= DOC_EMBEDDED_INSPECT_MAX_BYTES) break;
    checkDeadline(budget);
    inspected += 1;
    if (innerHasMacros(data, inner)) return { macros: true, inspected, readBytes: meter.bytes };
  }
  return { macros: false, inspected, readBytes: meter.bytes };
}

function matchZip(b: Buffer, listing: ZipListing, budget: SniffBudget): FileMatch[] {
  const names = listing.entries.map((e) => e.name);
  const has = new Set(names);
  const out: FileMatch[] = [];
  const macros = ooxmlHasMacros(names);
  if (has.has('[Content_Types].xml')) {
    const parts = OOXML.filter((k) => has.has(k.part));
    // 내장 매크로는 표지(hasMacros)만 — macroOoxml은 바깥 목록 기준이라 MIME·확장자 규칙은 바뀌지 않는다.
    const embedded = !macros && parts.length > 0 && scanEmbedded(b, listing.entries, budget).macros;
    for (const k of parts) {
      out.push(macros ? file(k.macroMime, [`${k.ext}m`], true, true) : file(k.mime, [`${k.ext}x`, `${k.ext}m`], embedded));
    }
  }
  const first = listing.entries[0];
  if (first !== undefined && first.name === 'mimetype' && first.method === 0 && first.compressedSize === HWPX_MIMETYPE.length) {
    const content = readStoredPrefix(b, first, HWPX_MIMETYPE.length);
    if (content?.toString('latin1') === HWPX_MIMETYPE && has.has('Contents/content.hpf')) {
      out.push(file('application/hwp+zip', ['hwpx'], names.some((n) => n.startsWith('Scripts/'))));
    }
  }
  return out;
}

const OLE_MACRO_NAMES = new Set(['MACROS', '_VBA_PROJECT_CUR', 'VBA']);
const HWP_SIGNATURE = 'HWP Document File';

function oleHasMacroStorage(listing: OleListing): boolean {
  return listing.entries.some((e) => e.type === 'storage' && OLE_MACRO_NAMES.has(e.name.toUpperCase()));
}

function matchOle(b: Buffer, listing: OleListing, budget: SniffBudget): FileMatch[] {
  const root = rootChildren(listing);
  const child = (name: string, type: 'stream' | 'storage') => root.find((e) => e.name === name && e.type === type);
  const vba = oleHasMacroStorage(listing);
  const out: FileMatch[] = [];
  const header = child('FileHeader', 'stream');
  if (header !== undefined && child('DocInfo', 'stream') !== undefined && child('BodyText', 'storage') !== undefined) {
    const prefix = readOleStreamPrefix(b, listing, header, 32, budget);
    if (prefix.toString('latin1', 0, HWP_SIGNATURE.length) === HWP_SIGNATURE) {
      out.push(file('application/x-hwp', ['hwp'], vba || child('Scripts', 'storage') !== undefined));
    }
  }
  if (child('WordDocument', 'stream') !== undefined) out.push(file('application/msword', ['doc'], vba));
  // .xls·.ppt는 목록만으로 매크로 부재를 증명할 수 없어 항상 true(TRD §6-1-1 (3) ★ 보수 표시).
  if (child('Workbook', 'stream') !== undefined) out.push(file('application/vnd.ms-excel', ['xls'], true));
  if (child('PowerPoint Document', 'stream') !== undefined) out.push(file('application/vnd.ms-powerpoint', ['ppt'], true));
  return out;
}

/** 이진 판정기 13종의 일치 목록. 컨테이너 규칙 위반은 DocSniffError(→ 415). */
export function binaryMatches(b: Buffer, budget: SniffBudget): DocMatch[] {
  const matches: DocMatch[] = [];
  for (const sniffer of MEDIA_SNIFFERS) {
    const media = sniffer(b);
    if (media !== undefined) matches.push({ kind: 'media', media });
  }
  const pdf = matchPdf(b);
  if (pdf !== undefined) matches.push(pdf);
  const zip = listZip(b, budget);
  if (zip !== undefined) matches.push(...matchZip(b, zip, budget));
  const ole = listOle(b, budget);
  if (ole !== undefined) matches.push(...matchOle(b, ole, budget));
  return matches;
}

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
/**
 * 확장자 → 텍스트 계열 MIME. 정본은 shared `ATTACHMENT_TEXT_EXTENSIONS`(웹 accept·표지와 같은 표)에서 파생한다.
 * 확장자는 사용자 입력이라 `Map`으로만 조회한다(일반 객체는 `constructor`·`__proto__` 같은 상속 속성이 걸린다).
 */
const TEXT_KINDS: ReadonlyMap<string, AttachmentFileMime> = new Map(
  ATTACHMENT_TEXT_MIMES.flatMap((mime) => ATTACHMENT_TEXT_EXTENSIONS[mime].map((ext) => [ext, mime] as const)),
);

/** 텍스트 판정 ①②: 유효 UTF-8(BOM 허용, 잘린·과장·서로게이트 실패) + NUL 0. */
export function isUtf8Text(b: Buffer): boolean {
  if (b.includes(0x00)) return false;
  try {
    STRICT_UTF8.decode(b);
    return true;
  } catch {
    return false;
  }
}

/**
 * 판정(TRD §6-1-1 (4) 판정 단계). `ext`는 원 파일명의 마지막 확장자(소문자, 없으면 '' — 텍스트 계열은 확장자로 MIME 확정).
 * 반환은 정확히 하나의 형식. 실패는 DocSniffError.
 */
export function classify(b: Buffer, ext: string, budget: SniffBudget): DocMatch {
  const matches = binaryMatches(b, budget);
  if (matches.length > 1) throw reject('polyglot');
  const [only] = matches;
  if (only !== undefined) return only;
  if (!isUtf8Text(b)) throw reject('no_match');
  const mime = TEXT_KINDS.get(ext);
  if (mime === undefined) throw reject('text_extension');
  return file(mime, [ext], false);
}

export type ExtensionCheck = { readonly ok: true; readonly ext: string } | { readonly ok: false; readonly code: 'extension_mismatch' | 'macro_extension_mismatch' };

/** 확장자-형식 일치(TRD §6-1-1 (1)·(4) 마지막 415 단계). 통과하면 저장 확장자(소문자 정규형). */
export function checkExtension(match: FileMatch, ext: string): ExtensionCheck {
  if (match.extensions.includes(ext)) return { ok: true, ext };
  // 매크로 감지 OOXML이 .docx/.xlsx/.pptx로 오면 전용 코드(ADR-002 §4-3-1).
  if (match.macroOoxml && match.extensions.some((e) => `${e.slice(0, -1)}x` === ext)) return { ok: false, code: 'macro_extension_mismatch' };
  return { ok: false, code: 'extension_mismatch' };
}
