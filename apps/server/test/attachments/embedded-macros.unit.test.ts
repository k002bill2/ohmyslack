import { describe, expect, it } from 'vitest';
import { SNIFF_DEADLINE_EVERY, type SniffBudget } from '../../src/modules/attachments/doc-budget.js';
import { checkExtension, classify, DOC_EMBEDDED_INSPECT_MAX, DOC_EMBEDDED_INSPECT_MAX_BYTES, scanEmbedded, type DocMatch } from '../../src/modules/attachments/doc-sniff.js';
import { listOle } from '../../src/modules/attachments/ole-list.js';
import { listZip } from '../../src/modules/attachments/zip-list.js';
import { ATTACHMENT_DOC_MAX_BYTES, DOC_OLE_MAX_DIR_SECTORS, DOC_SNIFF_DEADLINE_MS, DOC_ZIP_EOCD_SCAN_BYTES, DOC_ZIP_MAX_CD_BYTES, DOC_ZIP_MAX_ENTRIES } from '../../src/shared.js';
import { buildOle, docTree, macrosStorage, vbaProjectCurStorage, xlsTree } from './fixtures/ole-builder.js';
import { buildZip, docxEntries, hwpxEntries, pptxEntries, xlsxEntries, type ZipBuildEntry } from './fixtures/zip-builder.js';

/**
 * OOXML 안 내장 개체의 매크로 → has_macros(정본: TRD §6-1-1 (3) 「내장 개체」, THREAT_MODEL TM-ATT-07).
 * 내장 매크로는 hasMacros만 켜고 macroOoxml은 false — MIME·확장자는 바깥 형식 그대로(.pptx 415 아님).
 * 감지: 이름(매크로 형식 확장자, 압축 무관) + 무압축 내장 ZIP·OLE 목록(깊이 1, 서로 다른 데이터 범위 앞 DOC_EMBEDDED_INSPECT_MAX개 · 누적 읽기 DOC_EMBEDDED_INSPECT_MAX_BYTES). 압축 내장 내용은 보지 않음.
 */
const budget: SniffBudget = { now: () => 0, deadline: DOC_SNIFF_DEADLINE_MS };
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
type FileMatch = Extract<DocMatch, { kind: 'file' }>;

const classifyFile = (b: Buffer, ext: string, bgt: SniffBudget = budget): FileMatch => {
  const m = classify(b, ext, bgt);
  if (m.kind !== 'file') throw new Error('expected file match');
  return m;
};

const vba = { name: 'xl/vbaProject.bin', data: Buffer.from('vba') };
const macroXlsx = (): Buffer => buildZip(xlsxEntries([vba]));
const plainXlsx = (): Buffer => buildZip(xlsxEntries());
const pptxWith = (extra: ZipBuildEntry[]): Buffer => buildZip(pptxEntries(extra));
const embeddedMacros = (extra: ZipBuildEntry[]): boolean => classifyFile(pptxWith(extra), 'pptx').hasMacros;

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('expected throw');
}

describe('내장 개체 매크로 표지', () => {
  it('무압축 내장 xlsm(안에 xl/vbaProject.bin)이 든 pptx → has_macros=true, MIME pptx, .pptx 통과', () => {
    const outer = pptxWith([{ name: 'ppt/embeddings/a.xlsm', data: macroXlsx(), method: 0 }]);
    const match = classifyFile(outer, 'pptx');
    expect(match).toMatchObject({ mime: PPTX, hasMacros: true, macroOoxml: false });
    expect(checkExtension(match, 'pptx')).toEqual({ ok: true, ext: 'pptx' });
  });

  it('(i) 이름 규칙: 매크로 형식 확장자면 압축(method 8)·내용 무관 true — 목록 전체, 대소문자 무시', () => {
    for (const ext of ['xlsm', 'xltm', 'xlam', 'docm', 'dotm', 'pptm', 'potm', 'ppsm', 'ppam']) {
      expect(embeddedMacros([{ name: `ppt/embeddings/obj.${ext}`, data: Buffer.from('opaque'), method: 8 }]), ext).toBe(true);
    }
    expect(embeddedMacros([{ name: 'ppt/embeddings/Doc.DOCM', data: Buffer.from('opaque'), method: 8 }])).toBe(true);
  });

  it('.xlsb는 이름만으로 표지하지 않음(매크로 유무와 무관한 바이너리 형식) — 무압축이면 안쪽 vbaProject.bin이 있을 때만 true', () => {
    const xlsb = (extra: ZipBuildEntry[] = []): Buffer => buildZip(xlsxEntries([{ name: 'xl/workbook.bin' }, ...extra]));
    expect(embeddedMacros([{ name: 'ppt/embeddings/Book.xlsb', data: Buffer.from('opaque'), method: 8 }])).toBe(false);
    expect(embeddedMacros([{ name: 'ppt/embeddings/Book.xlsb', data: xlsb(), method: 0 }])).toBe(false);
    expect(embeddedMacros([{ name: 'ppt/embeddings/Book.xlsb', data: xlsb([vba]), method: 0 }])).toBe(true);
  });

  it('이름 규칙은 embeddings 폴더 아래만 — 다른 경로의 .xlsm 이름은 감지하지 않음', () => {
    expect(embeddedMacros([{ name: 'ppt/media/a.xlsm', data: Buffer.from('x'), method: 8 }])).toBe(false);
    expect(embeddedMacros([{ name: 'embeddings/a.xlsm', data: Buffer.from('x'), method: 8 }])).toBe(false);
  });

  it('(ii) 무압축 내장 ZIP은 이름이 xlsx여도 안쪽 목록의 vbaProject.bin·macrosheets로 true', () => {
    expect(embeddedMacros([{ name: 'ppt/embeddings/Microsoft_Excel_Worksheet.xlsx', data: macroXlsx(), method: 0 }])).toBe(true);
    const sheets = buildZip(xlsxEntries([{ name: 'xl/macrosheets/sheet1.xml' }]));
    expect(embeddedMacros([{ name: 'ppt/embeddings/b.xlsx', data: sheets, method: 0 }])).toBe(true);
  });

  it('(iii) 무압축 내장 OLE(oleObject*.bin·.xls·.doc) 안 _VBA_PROJECT_CUR·Macros 저장소 → true', () => {
    expect(embeddedMacros([{ name: 'ppt/embeddings/oleObject1.bin', data: buildOle([...xlsTree(), vbaProjectCurStorage()]), method: 0 }])).toBe(true);
    expect(embeddedMacros([{ name: 'ppt/embeddings/old.doc', data: buildOle([...docTree(), macrosStorage()]), method: 0 }])).toBe(true);
  });

  it('(iv) 무압축 내장 일반 xlsx·매크로 없는 oleObject·.xls(보수 표시 없음) → false', () => {
    expect(embeddedMacros([{ name: 'ppt/embeddings/a.xlsx', data: plainXlsx(), method: 0 }])).toBe(false);
    expect(embeddedMacros([{ name: 'ppt/embeddings/oleObject1.bin', data: buildOle(docTree()), method: 0 }])).toBe(false);
    expect(embeddedMacros([{ name: 'ppt/embeddings/sheet.xls', data: buildOle(xlsTree()), method: 0 }])).toBe(false);
  });

  it('(v) 압축(method 8) oleObject.bin·xlsx는 내용을 보지 않음 → false(압축 해제 0)', () => {
    expect(embeddedMacros([{ name: 'ppt/embeddings/oleObject1.bin', data: buildOle([...xlsTree(), vbaProjectCurStorage()]), method: 8 }])).toBe(false);
    expect(embeddedMacros([{ name: 'ppt/embeddings/a.xlsx', data: macroXlsx(), method: 8 }])).toBe(false);
  });

  it('(vi) 손상·암호화된 내장 ZIP/OLE → 감지 안 함, 바깥 판정(MIME·확장자) 불변', () => {
    const macro = macroXlsx();
    const ole = buildOle([...xlsTree(), vbaProjectCurStorage()]);
    const encrypted = buildZip(xlsxEntries([{ ...vba, flags: 1 }]));
    const baseline = classifyFile(pptxWith([{ name: 'ppt/embeddings/a.bin', data: Buffer.from('opaque'), method: 0 }]), 'pptx');
    for (const data of [macro.subarray(0, macro.length - 10), ole.subarray(0, 700), encrypted, Buffer.concat([macro.subarray(0, 4), Buffer.alloc(64)])]) {
      const match = classifyFile(pptxWith([{ name: 'ppt/embeddings/a.bin', data, method: 0 }]), 'pptx');
      expect(match).toEqual(baseline);
      expect(match.hasMacros).toBe(false);
    }
  });

  it('(vii) 정책 고정: 깊이 1만 — 내장 안의 내장(깊이 2) 매크로는 이름·내용 모두 감지하지 않음', () => {
    const depth2 = buildZip(xlsxEntries([{ name: 'xl/embeddings/b.xlsx', data: macroXlsx(), method: 0 }]));
    expect(embeddedMacros([{ name: 'ppt/embeddings/a.xlsx', data: depth2, method: 0 }])).toBe(false);
    const depth2Name = buildZip(xlsxEntries([{ name: 'xl/embeddings/b.xlsm', data: Buffer.from('x'), method: 8 }]));
    expect(embeddedMacros([{ name: 'ppt/embeddings/a.xlsx', data: depth2Name, method: 0 }])).toBe(false);
  });

  it('(viii) docx·xlsx·pptx 바깥 + 내장 매크로: 415 아님(x·m 확장자 모두 통과), MIME은 바깥 일반형', () => {
    const cases = [
      { bytes: buildZip(docxEntries([{ name: 'word/embeddings/a.xlsm', data: macroXlsx(), method: 0 }])), mime: DOCX, x: 'docx', m: 'docm' },
      { bytes: buildZip(xlsxEntries([{ name: 'xl/embeddings/oleObject1.bin', data: buildOle([...docTree(), macrosStorage()]), method: 0 }])), mime: XLSX, x: 'xlsx', m: 'xlsm' },
      { bytes: pptxWith([{ name: 'ppt/embeddings/a.docm', data: Buffer.from('x'), method: 8 }]), mime: PPTX, x: 'pptx', m: 'pptm' },
    ];
    for (const { bytes, mime, x, m } of cases) {
      const match = classifyFile(bytes, x);
      expect(match, mime).toMatchObject({ mime, hasMacros: true, macroOoxml: false });
      expect(checkExtension(match, x)).toEqual({ ok: true, ext: x });
      expect(checkExtension(match, m)).toEqual({ ok: true, ext: m });
    }
  });

  it('바깥 OOXML 자체 매크로가 있으면 기존대로 매크로형 MIME(내장 검사와 무관)', () => {
    const match = classifyFile(buildZip(pptxEntries([{ name: 'ppt/vbaProject.bin' }, { name: 'ppt/embeddings/a.xlsx', data: plainXlsx(), method: 0 }])), 'pptm');
    expect(match).toMatchObject({ mime: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12', hasMacros: true, macroOoxml: true });
  });

  it('범위: OOXML 바깥만 — HWPX의 embeddings 엔트리는 보지 않음', () => {
    const hwpx = buildZip(hwpxEntries([{ name: 'Contents/embeddings/a.xlsm', data: macroXlsx(), method: 0 }]));
    expect(classifyFile(hwpx, 'hwpx').hasMacros).toBe(false);
  });
});

describe('내장 개체 검사 비용 상한', () => {
  const plain = (n: number): ZipBuildEntry[] => Array.from({ length: n }, (_, i) => ({ name: `ppt/embeddings/p${i}.xlsx`, data: plainXlsx(), method: 0 }));

  it(`무압축 내장은 앞 ${DOC_EMBEDDED_INSPECT_MAX}개까지만 내용 검사 — 그 다음 개체의 내용 매크로는 감지 안 함, 이름 규칙은 계속`, () => {
    const at = (i: number): ZipBuildEntry => ({ name: `ppt/embeddings/z${i}.xlsx`, data: macroXlsx(), method: 0 });
    expect(embeddedMacros([...plain(DOC_EMBEDDED_INSPECT_MAX - 1), at(DOC_EMBEDDED_INSPECT_MAX)])).toBe(true);
    expect(embeddedMacros([...plain(DOC_EMBEDDED_INSPECT_MAX), at(DOC_EMBEDDED_INSPECT_MAX + 1)])).toBe(false);
    expect(embeddedMacros([...plain(DOC_EMBEDDED_INSPECT_MAX + 6), { name: 'ppt/embeddings/late.xlsm', data: Buffer.from('x'), method: 8 }])).toBe(true);
    // 압축 내장은 검사 개수에 넣지 않는다.
    const deflated = Array.from({ length: 100 }, (_, i): ZipBuildEntry => ({ name: `ppt/embeddings/d${i}.xlsx`, data: plainXlsx(), method: 8 }));
    expect(embeddedMacros([...deflated, at(1)])).toBe(true);
  });

  it('내장 검사 중 벽시계 마감 초과는 삼키지 않고 sniff_deadline(415)', () => {
    let n = 0;
    const ticking: SniffBudget = { now: () => n++, deadline: 3 };
    const outer = pptxWith(plain(8));
    expect(thrown(() => classify(outer, 'pptx', ticking))).toMatchObject({ code: 'unsupported_media_type', reason: 'sniff_deadline' });
  });

  // 최악 입력용 안쪽 ZIP: 엔트리 상한 × CD 최대(≈ DOC_ZIP_MAX_CD_BYTES). dupLast면 마지막 레코드 이름이 첫 이름과 같아 CD를 끝까지 읽은 뒤 거부.
  const maxCdInner = (dupLast = false): Buffer => {
    const nameLen = Math.floor(DOC_ZIP_MAX_CD_BYTES / DOC_ZIP_MAX_ENTRIES) - 46;
    const name = (i: number): string => `x/${String(dupLast && i === DOC_ZIP_MAX_ENTRIES - 3 ? 0 : i).padStart(nameLen - 2, '0')}`;
    return buildZip(xlsxEntries(Array.from({ length: DOC_ZIP_MAX_ENTRIES - 2 }, (_, i): ZipBuildEntry => ({ name: name(i), method: 0 }))));
  };
  const cdSizeOf = (zip: Buffer): number => zip.readUInt32LE(zip.length - 22 + 12);
  // 목록 판정기는 CD 순회를 마친 뒤 엔트리마다 로컬 헤더 고정 30 B를 계상하고 영역 겹침을 검사한다(SNIFF_DEADLINE_EVERY마다 deadline 1회).
  const LOCAL_HEADER = 30;
  const cdRounds = Math.ceil(DOC_ZIP_MAX_ENTRIES / SNIFF_DEADLINE_EVERY);
  // 바깥 스캔 창에 안쪽 EOCD가 들어오지 않게 끝에 64 KiB 넘는 패딩 엔트리를 둔다.
  const pad: ZipBuildEntry = { name: 'ppt/media/pad.bin', data: Buffer.alloc(DOC_ZIP_EOCD_SCAN_BYTES + 1), method: 0 };
  const scanOf = (outer: Buffer, bgt: SniffBudget = budget) => scanEmbedded(outer, listZip(outer, budget)?.entries ?? [], bgt);
  const counting = () => {
    const box = { calls: 0 };
    const bgt: SniffBudget = { now: () => { box.calls += 1; return 0; }, deadline: DOC_SNIFF_DEADLINE_MS };
    return { box, bgt };
  };
  const timed = (label: string, outer: Buffer): void => {
    const t0 = performance.now();
    classify(outer, 'pptx', { now: () => performance.now(), deadline: performance.now() + DOC_SNIFF_DEADLINE_MS });
    console.info(JSON.stringify({ event: 'embedded_macros_worst_case', label, outer_bytes: outer.length, ms: Math.round(performance.now() - t0) }));
  };

  it.each([
    ['목록 끝까지 읽힘', false],
    ['CD를 끝까지 읽은 뒤 마지막 레코드에서 거부', true],
  ])(`(x) 최악 CD: 서로 다른 최대 CD 내장이 누적 ${DOC_EMBEDDED_INSPECT_MAX_BYTES} B에 닿으면 멈춤 — 그 뒤 내장 매크로는 감지 안 함(%s)`, (_label, dupLast) => {
    const inner = maxCdInner(dupLast);
    if (!dupLast) expect(listZip(inner, budget)?.entries).toHaveLength(DOC_ZIP_MAX_ENTRIES);
    // dupLast는 CD 순회 마지막 레코드에서 거부 — 로컬 헤더 계상·영역 계산 전이다.
    const perInner = DOC_ZIP_EOCD_SCAN_BYTES + cdSizeOf(inner) + (dupLast ? 0 : LOCAL_HEADER * DOC_ZIP_MAX_ENTRIES);
    const expected = Math.ceil(DOC_EMBEDDED_INSPECT_MAX_BYTES / perInner);
    expect(expected).toBeLessThan(DOC_EMBEDDED_INSPECT_MAX);
    const copies = Array.from({ length: expected + 2 }, (_, i): ZipBuildEntry => ({ name: `ppt/embeddings/e${i}.bin`, data: inner, method: 0 }));
    const outer = pptxWith([...copies, { name: 'ppt/embeddings/late.xlsx', data: macroXlsx(), method: 0 }, pad]);
    const { box, bgt } = counting();
    const scan = scanOf(outer, bgt);
    expect(scan).toEqual({ macros: false, inspected: expected, readBytes: expected * perInner });
    // deadline 확인 = 내장마다 1회 + 안쪽 CD 순회·영역 계산 각각 SNIFF_DEADLINE_EVERY 레코드마다 1회(벽시계 대신 횟수로 고정).
    expect(box.calls).toBe(expected * (1 + cdRounds * (dupLast ? 1 : 2)));
    expect(classifyFile(outer, 'pptx')).toMatchObject({ mime: PPTX, hasMacros: false });
    timed(dupLast ? 'max_cd_rejected' : 'max_cd', outer);
  });

  it(`(x) 최악 스캔 창: 스캔 창(${DOC_ZIP_EOCD_SCAN_BYTES} B) 이상 내장 ${DOC_EMBEDDED_INSPECT_MAX}개 → 개수 상한까지, 누적 읽기는 총량 상한 아래`, () => {
    const inner = (i: number): Buffer => buildZip(xlsxEntries([{ name: `xl/media/f${i}.bin`, data: Buffer.alloc(DOC_ZIP_EOCD_SCAN_BYTES), method: 0 }]));
    const inners = Array.from({ length: DOC_EMBEDDED_INSPECT_MAX + 1 }, (_, i) => inner(i));
    const outer = pptxWith([...inners.map((data, i): ZipBuildEntry => ({ name: `ppt/embeddings/s${i}.xlsx`, data, method: 0 })), pad]);
    const perInner = (data: Buffer): number => DOC_ZIP_EOCD_SCAN_BYTES + cdSizeOf(data) + LOCAL_HEADER * 3;
    const readBytes = inners.slice(0, DOC_EMBEDDED_INSPECT_MAX).reduce((sum, d) => sum + perInner(d), 0);
    const { box, bgt } = counting();
    expect(scanOf(outer, bgt)).toEqual({ macros: false, inspected: DOC_EMBEDDED_INSPECT_MAX, readBytes });
    expect(readBytes).toBeLessThan(DOC_EMBEDDED_INSPECT_MAX_BYTES);
    expect(box.calls).toBe(DOC_EMBEDDED_INSPECT_MAX * 3);
    timed('max_scan_window', outer);
  });

  // OLE 계상 = 헤더 512 B + 섹터 단계 수 × 섹터 크기(FAT·디렉터리·미니 FAT 체인·미니 FAT 표 섹터마다 1단계).
  const OLE_HEADER = 512;
  const oleRead = (ole: Buffer, ss: number): number => OLE_HEADER + (listOle(ole, budget)?.steps ?? 0) * ss;
  // 디렉터리 섹터 상한까지 채운 v4(4 KiB 섹터) OLE.
  const dirCapOle = (): Buffer => buildOle(docTree(), { major: 4, extraDirSectors: DOC_OLE_MAX_DIR_SECTORS - 1 });

  it('무압축 내장 OLE는 헤더 + 읽은 섹터만큼 계상 — 정상 1건·디렉터리 순환으로 도중 거부 1건(거부도 셈)', () => {
    const ok = buildOle(docTree());
    const cyclic = buildOle(docTree(), { cyclicFat: true });
    // v3 정상: FAT 1 + 디렉터리 1 + 미니 FAT 체인 1 + 미니 FAT 표 1 = 4단계. 순환: FAT 1 + 디렉터리 1단계 뒤 ole_cycle.
    const okBytes = OLE_HEADER + 4 * 512;
    const cyclicBytes = OLE_HEADER + 2 * 512;
    expect(oleRead(ok, 512)).toBe(okBytes);
    expect(thrown(() => listOle(cyclic, budget))).toMatchObject({ reason: 'ole_cycle' });
    const outer = pptxWith([
      { name: 'ppt/embeddings/oleObject1.bin', data: ok, method: 0 },
      { name: 'ppt/embeddings/oleObject2.bin', data: cyclic, method: 0 },
      pad,
    ]);
    expect(scanOf(outer)).toEqual({ macros: false, inspected: 2, readBytes: okBytes + cyclicBytes });
  });

  it(`OLE 내장 누적 읽기가 ${DOC_EMBEDDED_INSPECT_MAX_BYTES} B에 닿으면 이후 내장 내용 검사를 멈춤`, () => {
    const big = dirCapOle();
    const perBig = oleRead(big, 4096);
    const bigs = (n: number): ZipBuildEntry[] => Array.from({ length: n }, (_, i) => ({ name: `ppt/embeddings/oleObject${i + 1}.bin`, data: big, method: 0 }));
    const late: ZipBuildEntry = { name: 'ppt/embeddings/late.bin', data: buildOle([...xlsTree(), vbaProjectCurStorage()]), method: 0 };
    const needed = Math.ceil(DOC_EMBEDDED_INSPECT_MAX_BYTES / perBig);
    expect(scanOf(pptxWith([...bigs(needed - 1), late, pad]))).toMatchObject({ macros: true, inspected: needed });
    expect(scanOf(pptxWith([...bigs(needed), late, pad]))).toEqual({ macros: false, inspected: needed, readBytes: needed * perBig });
  });

  // 업로드 상한 안에서 디렉터리 섹터 상한 + 남은 공간을 미니 FAT 체인으로 채운 v4 OLE — 안쪽 OLE 한 개의 계상이 가장 큰 모양.
  const maxOle = (room: number): Buffer =>
    buildOle(docTree(), { major: 4, extraDirSectors: DOC_OLE_MAX_DIR_SECTORS - 1, miniFatSectors: Math.floor(room / 4096) - DOC_OLE_MAX_DIR_SECTORS - 40 });
  const roomAfter = (used: number): number => ATTACHMENT_DOC_MAX_BYTES - used - DOC_ZIP_EOCD_SCAN_BYTES - 8192;

  it('(x) 최악 OLE: 최대 CD 내장 뒤 마지막 개체가 최대 OLE — 총량 상한을 넘는 건 그 한 개의 읽기량까지, 이후 매크로는 감지 안 함', () => {
    const inner = maxCdInner();
    const perInner = DOC_ZIP_EOCD_SCAN_BYTES + cdSizeOf(inner) + LOCAL_HEADER * DOC_ZIP_MAX_ENTRIES;
    const zips = Math.ceil(DOC_EMBEDDED_INSPECT_MAX_BYTES / perInner) - 1;
    const ole = maxOle(roomAfter(zips * (inner.length + 200)));
    const steps = listOle(ole, budget)?.steps ?? 0;
    expect(steps).toBeGreaterThan(2 * DOC_OLE_MAX_DIR_SECTORS);
    const perOle = OLE_HEADER + steps * 4096;
    expect(zips * perInner).toBeLessThan(DOC_EMBEDDED_INSPECT_MAX_BYTES);
    const outer = pptxWith([
      ...Array.from({ length: zips }, (_, i): ZipBuildEntry => ({ name: `ppt/embeddings/e${i}.bin`, data: inner, method: 0 })),
      { name: 'ppt/embeddings/oleObject1.bin', data: ole, method: 0 },
      { name: 'ppt/embeddings/late.xlsx', data: macroXlsx(), method: 0 },
      pad,
    ]);
    expect(outer.length).toBeLessThanOrEqual(ATTACHMENT_DOC_MAX_BYTES);
    const { box, bgt } = counting();
    expect(scanOf(outer, bgt)).toEqual({ macros: false, inspected: zips + 1, readBytes: zips * perInner + perOle });
    // deadline 확인: ZIP 내장 = 1 + CD 순회·영역 계산 주기, OLE 내장 = 1 + listOle 진입 1 + 단계 SNIFF_DEADLINE_EVERY마다 1.
    const zipCalls = 1 + 2 * cdRounds;
    expect(box.calls).toBe(zips * zipCalls + 2 + Math.floor(steps / SNIFF_DEADLINE_EVERY));
    expect(classifyFile(outer, 'pptx')).toMatchObject({ mime: PPTX, hasMacros: false });
    timed('max_cd_then_max_ole', outer);
  });

  it('(x) 최악 OLE 단독: 업로드 상한 크기의 OLE 한 개는 첫 개체로도 총량 상한을 넘어 계상 — 다음 내장부터 내용 검사 안 함', () => {
    const ole = maxOle(roomAfter(0));
    const steps = listOle(ole, budget)?.steps ?? 0;
    const perOle = OLE_HEADER + steps * 4096;
    expect(perOle).toBeGreaterThan(DOC_EMBEDDED_INSPECT_MAX_BYTES);
    const outer = pptxWith([
      { name: 'ppt/embeddings/oleObject1.bin', data: ole, method: 0 },
      { name: 'ppt/embeddings/late.xlsx', data: macroXlsx(), method: 0 },
      pad,
    ]);
    expect(outer.length).toBeLessThanOrEqual(ATTACHMENT_DOC_MAX_BYTES);
    const { box, bgt } = counting();
    expect(scanOf(outer, bgt)).toEqual({ macros: false, inspected: 1, readBytes: perOle });
    expect(box.calls).toBe(2 + Math.floor(steps / SNIFF_DEADLINE_EVERY));
    timed('max_ole_alone', outer);
  });

  it('같은 데이터 범위를 가리키는 별칭 CD 레코드가 든 바깥 문서는 영역 겹침이라 415 zip_overlap — 내장 검사에 닿지 않음', () => {
    const head = pptxEntries([{ name: 'ppt/embeddings/e0.xlsx', data: plainXlsx(), method: 0 }]);
    const firstLocal = head.slice(0, 2).reduce((sum, e) => sum + 30 + Buffer.byteLength(e.name as string) + (e.data?.length ?? 0), 0);
    const aliases = Array.from({ length: DOC_EMBEDDED_INSPECT_MAX + 16 }, (_, i): ZipBuildEntry => ({ name: `ppt/embeddings/a${i}.xlsx`, method: 0, localHeaderOffset: firstLocal, cdSize: plainXlsx().length }));
    const late: ZipBuildEntry = { name: 'ppt/embeddings/late.xlsx', data: macroXlsx(), method: 0 };
    const outer = buildZip([...head, ...aliases, late, pad]);
    expect(thrown(() => listZip(outer, budget))).toMatchObject({ code: 'unsupported_media_type', reason: 'zip_overlap' });
    expect(thrown(() => classify(outer, 'pptx', budget))).toMatchObject({ code: 'unsupported_media_type', reason: 'zip_overlap' });
  });

  it('scanEmbedded에 별칭 엔트리가 직접 들어와도 같은 데이터 범위는 한 번만 검사 — 개수 상한을 소모하지 않아 뒤의 내장 매크로도 감지', () => {
    const outer = pptxWith([
      { name: 'ppt/embeddings/e0.xlsx', data: plainXlsx(), method: 0 },
      { name: 'ppt/embeddings/late.xlsx', data: macroXlsx(), method: 0 },
      pad,
    ]);
    const entries = listZip(outer, budget)?.entries ?? [];
    const e0 = entries.find((e) => e.name === 'ppt/embeddings/e0.xlsx');
    if (e0 === undefined) throw new Error('fixture: e0 missing');
    const aliases = Array.from({ length: DOC_EMBEDDED_INSPECT_MAX + 16 }, (_, i) => ({ ...e0, name: `ppt/embeddings/a${i}.xlsx` }));
    const [first, ...rest] = entries;
    const aliased = first === undefined ? aliases : [first, e0, ...aliases, ...rest.filter((e) => e !== e0)];
    expect(scanEmbedded(outer, aliased, budget)).toMatchObject({ macros: true, inspected: 2 });
    expect(scanEmbedded(outer, aliased.filter((e) => e.name !== 'ppt/embeddings/late.xlsx'), budget)).toMatchObject({ macros: false, inspected: 1 });
  });
});
