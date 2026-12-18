import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { SNIFF_DEADLINE_EVERY, type ReadMeter, type SniffBudget } from '../../src/modules/attachments/doc-budget.js';
import { classify } from '../../src/modules/attachments/doc-sniff.js';
import { listZip } from '../../src/modules/attachments/zip-list.js';
import { DOC_SNIFF_DEADLINE_MS, DOC_ZIP_EOCD_SCAN_BYTES, DOC_ZIP_MAX_ENTRIES } from '../../src/shared.js';
import { buildZip, pptxEntries, type ZipBuildEntry } from './fixtures/zip-builder.js';

/**
 * 엔트리 영역 겹침은 서명 후보 유무와 무관하게 415(정본: TRD §6-1-1 (1) 「ZIP 컨테이너 규칙」, THREAT_MODEL TM-ATT-05·06·15).
 * 이 파일의 입력은 모두 스캔 창 안 서명 후보가 없다(EOCD 1개 = 진짜 EOCD, ZIP64 0개) — 후보 검증 경로가 아닌 상시 검사를 본다.
 */
const budget: SniffBudget = { now: () => 0, deadline: DOC_SNIFF_DEADLINE_MS };
const unsupported = (reason: string) => ({ code: 'unsupported_media_type', reason });
const EOCD = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const ZIP64_EOCD = Buffer.from([0x50, 0x4b, 0x06, 0x06]);
const ZIP64_LOCATOR = Buffer.from([0x50, 0x4b, 0x06, 0x07]);
const LOCAL_FIXED_LEN = 30;
const pad = (n: number): Buffer => Buffer.alloc(n, 0x61);

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('expected throw');
}

function countInWindow(zip: Buffer, sig: Buffer): number {
  let n = 0;
  for (let i = zip.indexOf(sig, Math.max(0, zip.length - DOC_ZIP_EOCD_SCAN_BYTES)); i !== -1; i = zip.indexOf(sig, i + 1)) n += 1;
  return n;
}

/** 진짜 EOCD 하나뿐이고 ZIP64 서명 0 — 후보 없는 입력임을 먼저 고정한다. */
function expectNoCandidates(zip: Buffer): void {
  expect(countInWindow(zip, EOCD)).toBe(1);
  expect(countInWindow(zip, ZIP64_EOCD) + countInWindow(zip, ZIP64_LOCATOR)).toBe(0);
}

const pptxWith = (extra: ZipBuildEntry[]): Buffer => buildZip(pptxEntries(extra));
const listed = (zip: Buffer) => listZip(zip, budget)?.entries.map((e) => e.name);
/** 주석 없는 EOCD의 cd_size·cd_offset. */
const cdSizeOf = (zip: Buffer): number => zip.readUInt32LE(zip.length - 10);
const cdOffsetOf = (zip: Buffer): number => zip.readUInt32LE(zip.length - 6);

/** 같은 로컬 헤더(같은 deflate 데이터)를 가리키는 CD 레코드 count개 — 비재귀 zip bomb의 모양. */
function aliasBomb(count: number): Buffer {
  const deflated = deflateRawSync(Buffer.alloc(1024 * 1024));
  const head = pptxEntries([{ name: 'ppt/media/payload.bin', data: deflated, method: 8 }]);
  const firstLocal = head.slice(0, 2).reduce((sum, e) => sum + LOCAL_FIXED_LEN + Buffer.byteLength(e.name as string) + (e.data?.length ?? 0), 0);
  const aliases = Array.from({ length: count }, (_, i): ZipBuildEntry => ({ name: `ppt/media/alias${i}.bin`, method: 8, localHeaderOffset: firstLocal, cdSize: deflated.length }));
  return buildZip([...head, ...aliases]);
}

describe('후보 없는 겹친 엔트리 — 상시 415 zip_overlap', () => {
  it('같은 deflate 데이터를 가리키는 CD 레코드 1,000개(서명 후보 없음)는 listZip·classify 모두 415 zip_overlap', () => {
    const zip = aliasBomb(1_000);
    expectNoCandidates(zip);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_overlap'));
    expect(thrown(() => classify(zip, 'pptx', budget))).toMatchObject(unsupported('zip_overlap'));
  });

  it('별칭 1개(CD 레코드 2개가 같은 로컬 헤더)도 415 zip_overlap', () => {
    const zip = aliasBomb(1);
    expectNoCandidates(zip);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_overlap'));
  });
});

describe('영역 경계 — 후보 없는 파일', () => {
  /** CD 레코드의 compressed_size만 덮어쓴다(로컬 헤더·배치는 그대로). 이름은 CD 시작 뒤에서 찾는다. */
  function withCdCompressedSize(zip: Buffer, name: string, size: number): Buffer {
    const out = Buffer.from(zip);
    const record = out.indexOf(Buffer.from(name), cdOffsetOf(out)) - 46;
    out.writeUInt32LE(size, record + 20);
    return out;
  }

  const twoStored = (): Buffer =>
    pptxWith([
      { name: 'ppt/media/a.bin', data: pad(8), method: 0 },
      { name: 'ppt/media/b.bin', data: pad(8), method: 0 },
    ]);

  it('데이터 끝이 다음 로컬 헤더에 정확히 맞닿으면(겹치지 않음) 허용', () => {
    const zip = withCdCompressedSize(twoStored(), 'ppt/media/a.bin', 8);
    expectNoCandidates(zip);
    expect(listed(zip)).toEqual(expect.arrayContaining(['ppt/media/a.bin', 'ppt/media/b.bin']));
  });

  it('데이터 끝이 다음 로컬 헤더를 1바이트 넘으면 415 zip_overlap', () => {
    const zip = withCdCompressedSize(twoStored(), 'ppt/media/a.bin', 9);
    expectNoCandidates(zip);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_overlap'));
  });

  it('마지막 엔트리 데이터가 중앙 디렉터리를 1바이트 넘으면 415 zip_overlap', () => {
    const zip = withCdCompressedSize(twoStored(), 'ppt/media/b.bin', 9);
    expectNoCandidates(zip);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_overlap'));
  });

  it('데이터 디스크립터(flag bit 3)의 16바이트 틈은 겹침이 아님 — CD compressed_size 기준으로 허용', () => {
    const zip = pptxWith([
      { name: 'ppt/media/a.bin', data: pad(8), method: 8, flags: 0x0008, gapAfter: Buffer.alloc(16) },
      { name: 'ppt/media/b.bin', data: pad(8), method: 8, flags: 0x0008, gapAfter: Buffer.alloc(16) },
    ]);
    expectNoCandidates(zip);
    expect(listed(zip)).toEqual(expect.arrayContaining(['ppt/media/a.bin', 'ppt/media/b.bin']));
  });

  /** CD 레코드 순서만 뒤집는다(로컬 헤더 배치·EOCD는 그대로) — CD 순서가 로컬 헤더 오프셋 순서와 반대인 파일. */
  function reverseCd(zip: Buffer): Buffer {
    const cdStart = cdOffsetOf(zip);
    const cdEnd = cdStart + cdSizeOf(zip);
    const records: Buffer[] = [];
    for (let at = cdStart; at < cdEnd; ) {
      const len = 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
      records.push(zip.subarray(at, at + len));
      at += len;
    }
    return Buffer.concat([zip.subarray(0, cdStart), ...records.reverse(), zip.subarray(cdEnd)]);
  }

  const threeStoredReversed = (): Buffer =>
    reverseCd(
      pptxWith([
        { name: 'ppt/media/a.bin', data: pad(8), method: 0 },
        { name: 'ppt/media/b.bin', data: pad(8), method: 0 },
        { name: 'ppt/media/c.bin', data: pad(8), method: 0 },
      ]),
    );

  it('CD 순서가 로컬 헤더 오프셋 순서와 반대인 정상 ZIP(겹침 없음)은 허용 — 영역은 오프셋 순으로 계산', () => {
    const zip = threeStoredReversed();
    expectNoCandidates(zip);
    const offsets = listZip(zip, budget)?.entries.map((e) => e.localHeaderOffset) ?? [];
    expect(offsets).toHaveLength(5);
    expect(offsets).toEqual([...offsets].sort((x, y) => y - x));
    expect(listed(zip)).toEqual(expect.arrayContaining(['ppt/media/a.bin', 'ppt/media/b.bin', 'ppt/media/c.bin']));
  });

  it('같은 CD 역순 파일에서 데이터가 다음 로컬 헤더를 1바이트 넘으면 415 zip_overlap', () => {
    const zip = withCdCompressedSize(threeStoredReversed(), 'ppt/media/a.bin', 9);
    expectNoCandidates(zip);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_overlap'));
  });

  it('로컬 헤더 서명 위조(후보 없음)는 415 zip_local_offset', () => {
    const zip = pptxWith([{ name: 'ppt/media/a.bin', data: pad(8), method: 0, localSignature: 0x04034a50 }]);
    expectNoCandidates(zip);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_local_offset'));
  });

  it('로컬 헤더 고정 30바이트가 중앙 디렉터리에 걸치면(후보 없음) 415 zip_local_offset', () => {
    const base = pptxWith([{ name: 'ppt/media/a.bin', data: pad(8), method: 0 }]);
    const zip = pptxWith([{ name: 'ppt/media/a.bin', data: pad(8), method: 0, localHeaderOffset: cdOffsetOf(base) - 10 }]);
    expectNoCandidates(zip);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_local_offset'));
  });
});

describe('성능 최악 — 엔트리 5,000(후보 없음)', () => {
  const counting = () => {
    const box = { calls: 0 };
    const meter: ReadMeter = { bytes: 0 };
    const bgt: SniffBudget = { now: () => { box.calls += 1; return 0; }, deadline: DOC_SNIFF_DEADLINE_MS, meter };
    return { box, meter, bgt };
  };
  const real = (): SniffBudget => ({ now: () => performance.now(), deadline: performance.now() + DOC_SNIFF_DEADLINE_MS });
  const timed = (label: string, zip: Buffer, run: () => unknown): void => {
    const t0 = performance.now();
    run();
    console.info(JSON.stringify({ event: 'zip_overlap_worst_case', label, bytes: zip.length, ms: Math.round(performance.now() - t0) }));
  };
  const rounds = Math.ceil(DOC_ZIP_MAX_ENTRIES / SNIFF_DEADLINE_EVERY);

  it('겹침 없는 최대 엔트리: 읽기 = 스캔 창 + 선언 CD + 로컬 헤더 30 B × 5,000, deadline 확인 = CD 순회 + 영역 계산', () => {
    const zip = pptxWith(Array.from({ length: DOC_ZIP_MAX_ENTRIES - 2 }, (_, i): ZipBuildEntry => ({ name: `f/${i}.xml`, data: pad(1) })));
    expectNoCandidates(zip);
    const { box, meter, bgt } = counting();
    expect(listZip(zip, bgt)?.entries).toHaveLength(DOC_ZIP_MAX_ENTRIES);
    expect(meter.bytes).toBe(Math.min(zip.length, DOC_ZIP_EOCD_SCAN_BYTES) + cdSizeOf(zip) + LOCAL_FIXED_LEN * DOC_ZIP_MAX_ENTRIES);
    expect(box.calls).toBe(2 * rounds);
    timed('no_overlap_max_entries', zip, () => expect(listZip(zip, real())?.entries).toHaveLength(DOC_ZIP_MAX_ENTRIES));
  });

  it('전부 한 데이터를 가리키는 최대 엔트리: 같은 읽기 계상, 첫 겹침에서 415 zip_overlap', () => {
    const zip = aliasBomb(DOC_ZIP_MAX_ENTRIES - 3);
    expectNoCandidates(zip);
    const { box, meter, bgt } = counting();
    expect(thrown(() => listZip(zip, bgt))).toMatchObject(unsupported('zip_overlap'));
    expect(meter.bytes).toBe(Math.min(zip.length, DOC_ZIP_EOCD_SCAN_BYTES) + cdSizeOf(zip) + LOCAL_FIXED_LEN * DOC_ZIP_MAX_ENTRIES);
    expect(box.calls).toBe(rounds + 1);
    timed('alias_bomb_max_entries', zip, () => expect(thrown(() => listZip(zip, real()))).toMatchObject(unsupported('zip_overlap')));
  });
});
