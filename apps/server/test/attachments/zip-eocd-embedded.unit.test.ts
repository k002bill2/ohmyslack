import { describe, expect, it } from 'vitest';
import type { SniffBudget } from '../../src/modules/attachments/doc-budget.js';
import { classify } from '../../src/modules/attachments/doc-sniff.js';
import { listZip } from '../../src/modules/attachments/zip-list.js';
import { DOC_SNIFF_DEADLINE_MS, DOC_ZIP_EOCD_SCAN_BYTES, DOC_ZIP_MAX_ENTRIES } from '../../src/shared.js';
import { buildZip, pptxEntries, xlsxEntries } from './fixtures/zip-builder.js';
import type { ZipBuildEntry } from './fixtures/zip-builder.js';

/**
 * 내장 Office 개체(무압축 저장 xlsx = ZIP)가 든 정상 OOXML(정본: TRD §6-1-1 (1) 「ZIP 컨테이너 규칙」).
 * 내부 ZIP의 EOCD 서명이 바깥 파일 끝 스캔 창 안에 평문으로 남는다. 엔트리 데이터 영역 안의 서명만 허용하고
 * 주석·로컬 헤더·엔트리 사이 틈·중앙 디렉터리의 서명은 계속 415다.
 */
const budget: SniffBudget = { now: () => 0, deadline: 1000 };
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const EOCD = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const ZIP64_EOCD = Buffer.from([0x50, 0x4b, 0x06, 0x06]);
const ZIP64_LOCATOR = Buffer.from([0x50, 0x4b, 0x06, 0x07]);
const unsupported = (reason: string) => ({ code: 'unsupported_media_type', reason });
const pad = (n: number): Buffer => Buffer.alloc(n, 0x61);

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('expected throw');
}

const pptxWith = (extra: ZipBuildEntry[]): Buffer => buildZip(pptxEntries(extra));
const listed = (zip: Buffer) => listZip(zip, budget)?.entries.map((e) => e.name);

function countInWindow(zip: Buffer, sig: Buffer): number {
  let n = 0;
  for (let i = zip.indexOf(sig, Math.max(0, zip.length - DOC_ZIP_EOCD_SCAN_BYTES)); i !== -1; i = zip.indexOf(sig, i + 1)) n += 1;
  return n;
}

describe('엔트리 데이터 안 서명 — 허용', () => {
  it('무압축 내장 xlsx(내부 EOCD 포함)가 든 pptx는 pptx로 판정된다', () => {
    const inner = buildZip(xlsxEntries());
    const zip = buildZip(pptxEntries([{ name: 'ppt/embeddings/x.xlsx', data: inner, method: 0 }]));
    expect(classify(zip, 'pptx', budget)).toMatchObject({ kind: 'file', mime: PPTX, hasMacros: false });
  });

  it('내장 xlsx 3개(서명 3개)와 데이터 끝 정확히 4바이트 서명도 허용', () => {
    const inner = buildZip(xlsxEntries());
    const zip = pptxWith([
      { name: 'ppt/embeddings/a.xlsx', data: inner, method: 0 },
      { name: 'ppt/embeddings/b.xlsx', data: inner, method: 0 },
      { name: 'ppt/embeddings/c.xlsx', data: inner, method: 0 },
      { name: 'ppt/media/edge.bin', data: Buffer.concat([pad(3), EOCD]), method: 0 },
      { name: 'ppt/media/start.bin', data: Buffer.concat([EOCD, pad(3)]), method: 0 },
    ]);
    expect(countInWindow(zip, EOCD)).toBe(6);
    expect(classify(zip, 'pptx', budget)).toMatchObject({ mime: PPTX });
  });

  it('(h) 압축(method 8) 엔트리 데이터 안 우연한 EOCD 서명도 허용', () => {
    const zip = pptxWith([{ name: 'ppt/media/image1.png', data: Buffer.concat([pad(10), EOCD, pad(10)]), method: 8 }]);
    expect(listed(zip)).toContain('ppt/media/image1.png');
  });

  it('(g) 엔트리 데이터 안 ZIP64 서명(PK\\x06\\x06·PK\\x06\\x07)은 허용', () => {
    const zip = pptxWith([{ name: 'ppt/media/a.bin', data: Buffer.concat([pad(5), ZIP64_EOCD, pad(5), ZIP64_LOCATOR, pad(5)]), method: 0 }]);
    expect(classify(zip, 'pptx', budget)).toMatchObject({ mime: PPTX });
  });
});

describe('엔트리 데이터 밖 서명 — 거부 유지', () => {
  it('(a) 파일 끝 정렬 EOCD가 2개(주석 조작)면 zip_eocd_multi', () => {
    expect(thrown(() => listZip(buildZip(pptxEntries(), { extraEocd: true }), budget))).toMatchObject(unsupported('zip_eocd_multi'));
  });

  it('(a) 엔트리 데이터 안 서명이라도 주석 길이로 파일 끝에 정렬되면 zip_eocd_multi', () => {
    const zip = pptxWith([{ name: 'ppt/media/a.bin', data: Buffer.concat([EOCD, Buffer.alloc(18)]), method: 0 }]);
    const at = zip.indexOf(EOCD);
    expect(listed(zip)).toContain('ppt/media/a.bin');
    zip.writeUInt16LE(zip.length - at - 22, at + 20);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_eocd_multi'));
  });

  it('(b) 진짜 EOCD 주석 안 서명(끝 정렬 아님)은 zip_eocd_multi', () => {
    const zip = buildZip(pptxEntries(), { comment: Buffer.concat([pad(2), EOCD, pad(2)]) });
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_eocd_multi'));
  });

  it('(c) 로컬 헤더 사이 틈의 서명은 zip_eocd_multi', () => {
    const zip = pptxWith([{ name: 'ppt/media/a.bin', data: pad(8), method: 0, gapAfter: Buffer.concat([EOCD, pad(4)]) }, { name: 'ppt/media/b.bin', data: pad(8) }]);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_eocd_multi'));
  });

  it('(c) 중앙 디렉터리 직전 패딩의 서명은 zip_eocd_multi', () => {
    const zip = pptxWith([{ name: 'ppt/media/a.bin', data: pad(8), method: 0, gapAfter: EOCD }]);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_eocd_multi'));
  });

  it('(c) 로컬 헤더 extra 필드 안 서명(데이터 영역 앞)은 zip_eocd_multi', () => {
    const zip = pptxWith([{ name: 'ppt/media/a.bin', data: pad(64), method: 0, localExtra: Buffer.concat([pad(4), EOCD, pad(4)]) }]);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_eocd_multi'));
  });

  it('(c) 중앙 디렉터리 안(엔트리 이름) 서명은 zip_eocd_multi', () => {
    const zip = pptxWith([{ name: Buffer.concat([Buffer.from('ppt/x'), EOCD]), data: pad(8) }]);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_eocd_multi'));
  });

  it('(d) 데이터 끝에 걸친 서명(3바이트 데이터 + 1바이트 틈)은 zip_eocd_multi', () => {
    const zip = pptxWith([
      { name: 'ppt/media/a.bin', data: Buffer.concat([pad(8), EOCD.subarray(0, 3)]), method: 0, gapAfter: EOCD.subarray(3) },
      { name: 'ppt/media/b.bin', data: pad(8) },
    ]);
    expect(countInWindow(zip, EOCD)).toBe(2);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_eocd_multi'));
  });

  it('(d) 데이터 시작에 걸친 서명(extra 끝 3바이트 + 데이터 1바이트)은 zip_eocd_multi', () => {
    const zip = pptxWith([{ name: 'ppt/media/a.bin', data: Buffer.concat([EOCD.subarray(3), pad(8)]), method: 0, localExtra: EOCD.subarray(0, 3) }]);
    expect(countInWindow(zip, EOCD)).toBe(2);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_eocd_multi'));
  });

  it('(e) 서명을 담은 엔트리의 로컬 헤더 서명이 위조면 zip_eocd_multi', () => {
    const zip = pptxWith([{ name: 'ppt/media/a.bin', data: Buffer.concat([pad(4), EOCD, pad(4)]), method: 0, localSignature: 0x04034b51 }]);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_eocd_multi'));
  });

  it('(e) 로컬 헤더 오프셋이 고정 30바이트를 담을 수 없는 위치면 zip_eocd_multi', () => {
    const base = pptxWith([{ name: 'ppt/media/a.bin', data: Buffer.concat([pad(4), EOCD, pad(4)]), method: 0 }]);
    const cdOffset = base.readUInt32LE(base.length - 6);
    const zip = pptxWith([{ name: 'ppt/media/a.bin', data: Buffer.concat([pad(4), EOCD, pad(4)]), method: 0, localHeaderOffset: cdOffset - 10 }]);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_eocd_multi'));
  });

  it('(e) 두 엔트리가 같은 로컬 헤더를 가리켜 데이터 영역이 겹치면 zip_eocd_multi', () => {
    const data = Buffer.concat([pad(4), EOCD, pad(4)]);
    const zip = pptxWith([
      { name: 'ppt/media/a.bin', data, method: 0 },
      { name: 'ppt/media/b.bin', data, method: 0, localHeaderOffset: 0 },
    ]);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_eocd_multi'));
  });

  it('(f) 진짜 EOCD 바로 앞 20바이트에 ZIP64 로케이터가 있으면 zip64', () => {
    expect(thrown(() => listZip(buildZip(pptxEntries(), { zip64Locator: true }), budget))).toMatchObject(unsupported('zip64'));
  });

  it('(f) 엔트리 데이터 밖(틈) ZIP64 서명은 zip64', () => {
    const zip = pptxWith([{ name: 'ppt/media/a.bin', data: pad(8), method: 0, gapAfter: Buffer.concat([ZIP64_EOCD, pad(4)]) }]);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip64'));
  });

  it('(f) 진짜 EOCD 주석 안 ZIP64 서명은 zip64', () => {
    const zip = buildZip(pptxEntries(), { comment: Buffer.concat([pad(2), ZIP64_LOCATOR, pad(2)]) });
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip64'));
  });
});

describe('후보 영역 검증 실패 사유 — 후보 종류에 맞춤', () => {
  it('ZIP64 후보만 있고 로컬 헤더 서명이 위조면 zip64', () => {
    const zip = pptxWith([{ name: 'ppt/media/a.bin', data: Buffer.concat([pad(4), ZIP64_EOCD, pad(4)]), method: 0, localSignature: 0x04034b51 }]);
    expect(countInWindow(zip, EOCD)).toBe(1);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip64'));
  });

  it('ZIP64 후보만 있고 두 엔트리 데이터 영역이 겹치면 zip64', () => {
    const data = Buffer.concat([pad(4), ZIP64_LOCATOR, pad(4)]);
    const zip = pptxWith([
      { name: 'ppt/media/a.bin', data, method: 0 },
      { name: 'ppt/media/b.bin', data, method: 0, localHeaderOffset: 0 },
    ]);
    expect(countInWindow(zip, EOCD)).toBe(1);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip64'));
  });

  it('EOCD 후보와 ZIP64 후보가 섞이고 로컬 헤더 서명이 위조면 zip_eocd_multi', () => {
    const zip = pptxWith([
      { name: 'ppt/media/a.bin', data: Buffer.concat([pad(4), ZIP64_EOCD, pad(4)]), method: 0, localSignature: 0x04034b51 },
      { name: 'ppt/media/b.bin', data: Buffer.concat([pad(4), EOCD, pad(4)]), method: 0 },
    ]);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_eocd_multi'));
  });
});

describe('영역 경계·로컬 헤더 위조·후보 없는 겹침 정책', () => {
  /** CD 레코드의 compressed_size만 덮어쓴다(로컬 헤더·배치는 그대로). 이름은 CD 시작 뒤에서 찾는다. */
  function withCdCompressedSize(zip: Buffer, name: string, size: number): Buffer {
    const out = Buffer.from(zip);
    const cdOffset = out.readUInt32LE(out.length - 6);
    const record = out.indexOf(Buffer.from(name), cdOffset) - 46;
    out.writeUInt32LE(size, record + 20);
    return out;
  }

  const touching = (): Buffer =>
    pptxWith([
      { name: 'ppt/media/a.bin', data: pad(8), method: 0 },
      { name: 'ppt/media/b.bin', data: Buffer.concat([pad(4), EOCD, pad(4)]), method: 0 },
    ]);

  it('다른 로컬 헤더의 엔트리: compressed_size가 다음 로컬 헤더에 정확히 맞닿으면 허용', () => {
    const zip = withCdCompressedSize(touching(), 'ppt/media/a.bin', 8);
    expect(countInWindow(zip, EOCD)).toBe(2);
    expect(listed(zip)).toEqual(expect.arrayContaining(['ppt/media/a.bin', 'ppt/media/b.bin']));
  });

  it('다른 로컬 헤더의 엔트리: compressed_size가 다음 로컬 헤더를 1바이트 넘으면 zip_eocd_multi', () => {
    const zip = withCdCompressedSize(touching(), 'ppt/media/a.bin', 9);
    expect(thrown(() => listZip(zip, budget))).toMatchObject(unsupported('zip_eocd_multi'));
  });

  it('서명 없는 앞 엔트리의 로컬 헤더 2번째 바이트 위조도 판별한다(위조 전 허용 → 위조 후 zip_eocd_multi)', () => {
    const build = (localSignature?: number): Buffer =>
      pptxWith([
        { name: 'ppt/media/a.bin', data: pad(8), method: 0, ...(localSignature === undefined ? {} : { localSignature }) },
        { name: 'ppt/media/b.bin', data: Buffer.concat([pad(4), EOCD, pad(4)]), method: 0 },
      ]);
    expect(listed(build())).toContain('ppt/media/a.bin');
    expect(thrown(() => listZip(build(0x04034a50), budget))).toMatchObject(unsupported('zip_eocd_multi'));
  });

  it('현재 정책: 후보 없으면 겹침 미검사 — 창 안 서명 후보 없는 겹친 엔트리 ZIP은 통과', () => {
    const data = pad(16);
    const zip = pptxWith([
      { name: 'ppt/media/a.bin', data, method: 0 },
      { name: 'ppt/media/b.bin', data, method: 0, localHeaderOffset: 0 },
    ]);
    expect(countInWindow(zip, EOCD)).toBe(1);
    expect(countInWindow(zip, ZIP64_EOCD) + countInWindow(zip, ZIP64_LOCATOR)).toBe(0);
    expect(listed(zip)).toEqual(expect.arrayContaining(['ppt/media/a.bin', 'ppt/media/b.bin']));
  });
});

describe('(j) 성능 — 후보 검증은 O((n + h) log n)', () => {
  const real = (): SniffBudget => {
    const start = performance.now();
    return { now: () => performance.now(), deadline: start + DOC_SNIFF_DEADLINE_MS };
  };

  it('엔트리 5,000 + 창 안 서명(CD 이름)은 상한 안에서 zip_eocd_multi', () => {
    const entries: ZipBuildEntry[] = Array.from({ length: DOC_ZIP_MAX_ENTRIES - 3 }, (_, i) => ({ name: `f/${i}.xml` }));
    const zip = pptxWith([...entries, { name: Buffer.concat([Buffer.from('z/'), EOCD]), data: pad(1) }]);
    const t0 = performance.now();
    expect(thrown(() => listZip(zip, real()))).toMatchObject(unsupported('zip_eocd_multi'));
    expect(performance.now() - t0).toBeLessThan(DOC_SNIFF_DEADLINE_MS);
  });

  /** 서명 + 0x00×4 반복. 4바이트 주기면 어떤 후보의 주석 길이 필드가 'PK'로 읽혀 끝 정렬 EOCD가 하나 더 생길 수 있다(→ (a) 거부). */
  const sigRun = (n: number): Buffer => Buffer.concat(Array.from({ length: n }, () => Buffer.concat([EOCD, Buffer.alloc(4)])));

  it('무압축 엔트리 1개에 서명 7,500개(창 거의 가득)는 상한 안에서 허용', () => {
    const zip = pptxWith([{ name: 'ppt/embeddings/many.bin', data: sigRun(7_500), method: 0 }]);
    expect(countInWindow(zip, EOCD)).toBe(7_501);
    const t0 = performance.now();
    expect(classify(zip, 'pptx', real())).toMatchObject({ mime: PPTX });
    expect(performance.now() - t0).toBeLessThan(DOC_SNIFF_DEADLINE_MS);
  });

  it('엔트리 1,000 + 창 안 서명 1,000개는 상한 안에서 허용', () => {
    const entries: ZipBuildEntry[] = Array.from({ length: 1_000 }, (_, i) => ({ name: `f/${i}.xml`, data: pad(1) }));
    const zip = pptxWith([...entries, { name: 'ppt/embeddings/many.bin', data: sigRun(1_000), method: 0 }]);
    expect(countInWindow(zip, EOCD)).toBe(1_001);
    const t0 = performance.now();
    expect(listZip(zip, real())?.entries).toHaveLength(1_003);
    expect(performance.now() - t0).toBeLessThan(DOC_SNIFF_DEADLINE_MS);
  });

  it('후보 검증 단계도 벽시계 상한을 확인한다(가짜 시계)', () => {
    const zip = pptxWith([{ name: 'ppt/embeddings/many.bin', data: sigRun(7_500), method: 0 }]);
    let calls = 0;
    const late: SniffBudget = { now: () => (calls++ === 0 ? 0 : 1001), deadline: 1000 };
    expect(thrown(() => listZip(zip, late))).toMatchObject(unsupported('sniff_deadline'));
    expect(calls).toBe(2);
  });
});
