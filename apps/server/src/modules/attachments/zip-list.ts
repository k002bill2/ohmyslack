import { DOC_ZIP_EOCD_SCAN_BYTES, DOC_ZIP_MAX_CD_BYTES, DOC_ZIP_MAX_ENTRIES, DOC_ZIP_MAX_NAME_BYTES } from '../../shared.js';
import { chargeRead, checkDeadline, DocSniffError, reject, SNIFF_DEADLINE_EVERY } from './doc-budget.js';
import type { SniffBudget } from './doc-budget.js';

/**
 * ZIP 중앙 디렉터리 목록 판정기(정본: TRD §6-1-1 (1) 「ZIP 컨테이너 규칙」·(2) 자원 상한).
 * EOCD·중앙 디렉터리 **목록만** 읽는다. 압축 해제·XML 파싱은 0이고, 예외는 무압축 엔트리의 고정 길이 접두 읽기(readStoredPrefix),
 * 엔트리당 1회 로컬 헤더 고정 30바이트 읽기(dataRanges — 영역 겹침 상시 검사, 서명 후보 검증도 같은 영역을 씀),
 * 내장 개체 목록 검사용 무압축 엔트리의 로컬 헤더 고정 30바이트 + 데이터 범위 참조(storedData — 복사 없이 같은 목록 판정기에 넘김)뿐이다.
 * 추가 할당은 중앙 디렉터리 크기(DOC_ZIP_MAX_CD_BYTES)·엔트리 수에 비례한다.
 */
export interface ZipEntry {
  readonly name: string;
  readonly method: number;
  readonly flags: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
}

export interface ZipListing {
  readonly entries: readonly ZipEntry[];
}

const SIG_LOCAL = 0x04034b50; // PK\x03\x04
const SIG_CD = 0x02014b50; // PK\x01\x02
const SIG_EOCD = 0x06054b50; // PK\x05\x06
const SIG_ZIP64_EOCD = 0x06064b50; // PK\x06\x06
const SIG_ZIP64_LOCATOR = 0x07064b50; // PK\x06\x07
const EOCD_LEN = 22;
const ZIP64_LOCATOR_LEN = 20;
const CD_FIXED_LEN = 46;
const LOCAL_FIXED_LEN = 30;
const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;
const FLAG_ENCRYPTED = 0x0001;

interface Eocd {
  readonly offset: number;
  readonly disk: number;
  readonly cdDisk: number;
  readonly entriesOnDisk: number;
  readonly totalEntries: number;
  readonly cdSize: number;
  readonly cdOffset: number;
}

/** 스캔 창(파일 끝 DOC_ZIP_EOCD_SCAN_BYTES) 안의 서명 출현 위치를 모두 모은다. */
function scanSignatures(b: Buffer, sig: number): number[] {
  const found: number[] = [];
  const start = Math.max(0, b.length - DOC_ZIP_EOCD_SCAN_BYTES);
  for (let i = b.length - 4; i >= start; i -= 1) {
    if (b.readUInt32LE(i) === sig) found.push(i);
  }
  return found;
}

/** 창 안 서명 후보. 진짜 EOCD 앞에 있고, 검증 실패 시 reason으로 415. */
interface Candidate {
  readonly at: number;
  readonly reason: 'zip_eocd_multi' | 'zip64';
}

const SIG_LEN = 4;

/** 22+주석 길이로 파일 끝에 정확히 닿는 EOCD 후보인지(잔여 바이트 0). */
const endAligned = (b: Buffer, at: number): boolean => at + EOCD_LEN <= b.length && at + EOCD_LEN + b.readUInt16LE(at + 20) === b.length;

/**
 * 창 안 EOCD 서명 중 파일 끝 정렬은 정확히 하나(0 → zip_eocd, 2+ → zip_eocd_multi). 그 뒤(주석)의 서명은 모호성이라 zip_eocd_multi.
 * 앞의 서명은 후보로 돌려주고 중앙 디렉터리를 읽은 뒤 엔트리 데이터 영역 안인지 검증한다(verifyCandidates).
 */
function findEocd(b: Buffer): { offset: number; before: number[] } {
  const hits = scanSignatures(b, SIG_EOCD);
  const aligned = hits.filter((at) => endAligned(b, at));
  if (aligned.length > 1) throw reject('zip_eocd_multi');
  const [offset] = aligned;
  if (offset === undefined) throw reject('zip_eocd');
  if (hits.some((at) => at > offset)) throw reject('zip_eocd_multi');
  return { offset, before: hits.filter((at) => at < offset) };
}

function parseEocd(b: Buffer, offset: number): Eocd {
  return {
    offset,
    disk: b.readUInt16LE(offset + 4),
    cdDisk: b.readUInt16LE(offset + 6),
    entriesOnDisk: b.readUInt16LE(offset + 8),
    totalEntries: b.readUInt16LE(offset + 10),
    cdSize: b.readUInt32LE(offset + 12),
    cdOffset: b.readUInt32LE(offset + 16),
  };
}

/**
 * ZIP64 → 분할 → 엔트리 수 상한 → CD 크기 상한 → 오프셋 일치 순. 상한 검사는 중앙 디렉터리를 읽기 전이다.
 * EOCD 바로 앞 20바이트(로케이터 자리)의 로케이터·EOCD 뒤 ZIP64 서명은 즉시 zip64. 그 밖의 ZIP64 서명은 후보로 돌려준다.
 */
function validateEocd(b: Buffer, e: Eocd): number[] {
  const locatorAt = e.offset - ZIP64_LOCATOR_LEN;
  if (locatorAt >= 0 && b.readUInt32LE(locatorAt) === SIG_ZIP64_LOCATOR) throw reject('zip64');
  const zip64 = [...scanSignatures(b, SIG_ZIP64_EOCD), ...scanSignatures(b, SIG_ZIP64_LOCATOR)];
  if (zip64.some((at) => at > e.offset)) throw reject('zip64');
  const u16 = [e.disk, e.cdDisk, e.entriesOnDisk, e.totalEntries];
  if (u16.some((v) => v === U16_MAX) || e.cdSize === U32_MAX || e.cdOffset === U32_MAX) throw reject('zip64');
  if (e.disk !== 0 || e.cdDisk !== 0 || e.entriesOnDisk !== e.totalEntries) throw reject('zip_split');
  if (e.totalEntries > DOC_ZIP_MAX_ENTRIES) throw reject('zip_entries');
  if (e.cdSize > DOC_ZIP_MAX_CD_BYTES) throw reject('zip_cd_bytes');
  if (e.cdOffset + e.cdSize !== e.offset) throw reject('zip_cd_offset');
  return zip64;
}

const nameDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function decodeName(raw: Buffer): string {
  let name: string;
  try {
    name = nameDecoder.decode(raw);
  } catch {
    throw reject('zip_name_utf8');
  }
  if (name.includes('\0')) throw reject('zip_name_nul');
  return name;
}

/** 중앙 디렉터리 레코드 하나. 반환 next는 다음 레코드 시작 오프셋이다. */
function parseCdRecord(b: Buffer, at: number, e: Eocd): { entry: ZipEntry; next: number } {
  if (at + CD_FIXED_LEN > e.offset || b.readUInt32LE(at) !== SIG_CD) throw reject('zip_cd_record');
  const nameLen = b.readUInt16LE(at + 28);
  const next = at + CD_FIXED_LEN + nameLen + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  if (next > e.offset) throw reject('zip_cd_record');
  if (nameLen > DOC_ZIP_MAX_NAME_BYTES) throw reject('zip_name_bytes');
  const entry: ZipEntry = {
    name: decodeName(b.subarray(at + CD_FIXED_LEN, at + CD_FIXED_LEN + nameLen)),
    flags: b.readUInt16LE(at + 8),
    method: b.readUInt16LE(at + 10),
    compressedSize: b.readUInt32LE(at + 20),
    uncompressedSize: b.readUInt32LE(at + 24),
    localHeaderOffset: b.readUInt32LE(at + 42),
  };
  if (entry.compressedSize === U32_MAX || entry.uncompressedSize === U32_MAX || entry.localHeaderOffset === U32_MAX) {
    throw reject('zip64');
  }
  if ((entry.flags & FLAG_ENCRYPTED) !== 0) throw new DocSniffError('encrypted_document', 'zip_encrypted');
  if (entry.localHeaderOffset >= e.cdOffset) throw reject('zip_local_offset');
  return { entry, next };
}

function walkCd(b: Buffer, e: Eocd, budget: SniffBudget): ZipEntry[] {
  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  let at = e.cdOffset;
  for (let i = 0; i < e.totalEntries; i += 1) {
    if (i % SNIFF_DEADLINE_EVERY === 0) checkDeadline(budget);
    const { entry, next } = parseCdRecord(b, at, e);
    if (names.has(entry.name)) throw reject('zip_name_dup');
    names.add(entry.name);
    entries.push(entry);
    at = next;
  }
  if (at !== e.offset) throw reject('zip_cd_count');
  return entries;
}

/**
 * undefined = ZIP 아님(오프셋 0이 PK\x03\x04가 아님) → 호출자는 "불일치"로 본다.
 * ZIP 서명인데 규칙을 어기면 DocSniffError를 던진다(→ 415).
 */
export function listZip(b: Buffer, budget: SniffBudget): ZipListing | undefined {
  if (b.length < 4 || b.readUInt32LE(0) !== SIG_LOCAL) return undefined;
  // 읽는 양은 읽기 전에 센다: 스캔 창(1회분) → 선언 cd_size(상한 검사 통과 뒤, 레코드 순회 전) → 엔트리 로컬 헤더(영역 계산, 항상).
  chargeRead(budget, Math.min(b.length, DOC_ZIP_EOCD_SCAN_BYTES));
  const found = findEocd(b);
  const eocd = parseEocd(b, found.offset);
  const zip64 = validateEocd(b, eocd);
  chargeRead(budget, eocd.cdSize);
  const entries = walkCd(b, eocd, budget);
  const candidates: Candidate[] = [
    ...found.before.map((at): Candidate => ({ at, reason: 'zip_eocd_multi' })),
    ...zip64.map((at): Candidate => ({ at, reason: 'zip64' })),
  ];
  chargeRead(budget, LOCAL_FIXED_LEN * entries.length);
  if (candidates.length > 0) verifyCandidates(b, eocd, entries, candidates, budget);
  else dataRanges(b, eocd, entries, budget, NO_CANDIDATE_REASONS);
  return { entries };
}

/** 엔트리 데이터 영역 [start, end). */
interface DataRange {
  readonly start: number;
  readonly end: number;
}

/** 영역 계산 실패 사유. 서명 후보가 있으면 둘 다 후보 집합의 사유(verifyCandidates), 없으면 NO_CANDIDATE_REASONS. */
interface RangeReasons {
  readonly local: string;
  readonly overlap: string;
}

const NO_CANDIDATE_REASONS: RangeReasons = { local: 'zip_local_offset', overlap: 'zip_overlap' };

/**
 * 엔트리 데이터 영역을 로컬 헤더 오프셋 순으로 만든다. 로컬 헤더 서명·범위가 틀리면 reasons.local, 데이터가 다음 로컬 헤더(마지막은 CD)를
 * 넘으면(영역 겹침 — 같은 로컬 헤더를 가리키는 별칭 CD 레코드 포함) reasons.overlap. 결과 영역은 서로 겹치지 않고 start 오름차순이다.
 * 데이터 디스크립터(flag bit 3)는 CD compressed_size로 끝을 잡으므로 디스크립터 바이트는 다음 로컬 헤더 앞 틈이 된다.
 */
function dataRanges(b: Buffer, e: Eocd, entries: readonly ZipEntry[], budget: SniffBudget, reasons: RangeReasons): DataRange[] {
  const sorted = [...entries].sort((x, y) => x.localHeaderOffset - y.localHeaderOffset);
  const ranges: DataRange[] = [];
  sorted.forEach((entry, i) => {
    if (i % SNIFF_DEADLINE_EVERY === 0) checkDeadline(budget);
    const lh = entry.localHeaderOffset;
    if (lh + LOCAL_FIXED_LEN > e.cdOffset || b.readUInt32LE(lh) !== SIG_LOCAL) throw reject(reasons.local);
    const start = lh + LOCAL_FIXED_LEN + b.readUInt16LE(lh + 26) + b.readUInt16LE(lh + 28);
    const end = start + entry.compressedSize;
    if (end > (sorted[i + 1]?.localHeaderOffset ?? e.cdOffset)) throw reject(reasons.overlap);
    ranges.push({ start, end });
  });
  return ranges;
}

/** start <= at 인 마지막 영역(없으면 undefined). ranges는 start 오름차순. */
function rangeAtOrBefore(ranges: readonly DataRange[], at: number): DataRange | undefined {
  let lo = 0;
  let hi = ranges.length - 1;
  let found: DataRange | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const r = ranges[mid];
    if (r !== undefined && r.start <= at) {
      found = r;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/**
 * 진짜 EOCD 앞 서명 후보(EOCD·ZIP64)는 서명 4바이트 전체가 어떤 엔트리의 데이터 영역 안일 때만 허용한다(내장 무압축 ZIP 등).
 * CD 영역·로컬 헤더·엔트리 사이 틈·경계에 걸치면 후보의 reason으로 415. 영역 계산 실패는 EOCD 후보가 하나라도 있으면
 * zip_eocd_multi, ZIP64 후보만 있으면 zip64. O((n + h) log n).
 */
function verifyCandidates(b: Buffer, e: Eocd, entries: readonly ZipEntry[], candidates: readonly Candidate[], budget: SniffBudget): void {
  const inCd = candidates.find((c) => c.at + SIG_LEN > e.cdOffset);
  if (inCd !== undefined) throw reject(inCd.reason);
  const failReason = candidates.some((c) => c.reason === 'zip_eocd_multi') ? 'zip_eocd_multi' : 'zip64';
  const ranges = dataRanges(b, e, entries, budget, { local: failReason, overlap: failReason });
  candidates.forEach((c, i) => {
    if (i % SNIFF_DEADLINE_EVERY === 0) checkDeadline(budget);
    const r = rangeAtOrBefore(ranges, c.at);
    if (r === undefined || c.at + SIG_LEN > r.end) throw reject(c.reason);
  });
}

/**
 * 무압축(method 0) 엔트리의 데이터 전체 범위(복사 없는 subarray). 내장 개체 목록 검사용 — 안쪽도 목록 판정기만 읽는다.
 * method != 0·암호화·로컬 헤더 불일치·범위 밖이면 undefined.
 */
export function storedData(b: Buffer, entry: ZipEntry): Buffer | undefined {
  if (entry.method !== 0 || (entry.flags & FLAG_ENCRYPTED) !== 0) return undefined;
  const at = entry.localHeaderOffset;
  if (at + LOCAL_FIXED_LEN > b.length || b.readUInt32LE(at) !== SIG_LOCAL) return undefined;
  const start = at + LOCAL_FIXED_LEN + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28);
  if (start + entry.compressedSize > b.length) return undefined;
  return b.subarray(start, start + entry.compressedSize);
}

/**
 * 무압축(method 0) 엔트리 데이터 접두의 고정 길이 읽기. 로컬 헤더(PK\x03\x04)를 확인하고 30+이름+extra를 건너뛴다.
 * method != 0·암호화·범위 밖이면 undefined. 최대 min(n, compressedSize) 바이트만 읽는다(잘라 내지 않고 범위 밖이면 undefined).
 */
export function readStoredPrefix(b: Buffer, entry: ZipEntry, n: number): Buffer | undefined {
  if (entry.method !== 0 || (entry.flags & FLAG_ENCRYPTED) !== 0) return undefined;
  const at = entry.localHeaderOffset;
  if (at + LOCAL_FIXED_LEN > b.length || b.readUInt32LE(at) !== SIG_LOCAL) return undefined;
  const start = at + LOCAL_FIXED_LEN + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28);
  const len = Math.max(0, Math.min(n, entry.compressedSize));
  if (start + len > b.length) return undefined;
  return Buffer.from(b.subarray(start, start + len));
}
