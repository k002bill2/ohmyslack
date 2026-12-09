import { execFileSync, spawn as nodeSpawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { loadPreviewConfig, type PreviewConfig } from '../../src/modules/attachments/preview-config.js';
import { createDockerConverter, dockerRunArgs, type ConversionResult, type PreviewFilter, type SpawnFn } from '../../src/modules/attachments/preview-worker.js';
import { PREVIEW_MAX_PAGES } from '../../src/shared.js';
import { buildOle, encryptedTree } from './fixtures/ole-builder.js';
import { UNSAFE_VBA_PROFILE_XCU, VBA_MARKERS, vbaDocm, vbaXlsm } from './fixtures/vba-builder.js';
import { pdfOf } from './preview-fixtures.js';
import { externalLinkDocx, externalLinkFodt, MACRO_MARKER, macroFodt, UNSAFE_PROFILE_XCU, zipBombDocx } from './preview-office-fixtures.js';

/**
 * Office 실변환·보안 실측(`PREVIEW_REAL=1`일 때만 — CI 제외). 로컬 Docker와 S3 변환 이미지(`sh docker/docconv/build.sh`)가 필요하다.
 * 정본: TRD §6-1-2 (3) 「LibreOffice 설정」·성공 판정·외부 참조, THREAT_MODEL TM-ATT-07·12–22. 결과 표를 stdout에 남긴다.
 * 선택 env: `PREVIEW_OFFICE_SAMPLES`(형식별 소/중/대 표본 폴더 — docprev-spike samples, 저장소 밖), `PREVIEW_CONTROL_IMAGE`(잠금 없는 대조 이미지 — 매크로 표본 유효성 대조).
 */
const REAL = process.env['PREVIEW_REAL'] === '1';
const SAMPLES = process.env['PREVIEW_OFFICE_SAMPLES'] ?? '';
const CONTROL_IMAGE = process.env['PREVIEW_CONTROL_IMAGE'] ?? '';

function summary(result: ConversionResult): { status: string; pageCount: number | null; truncated: boolean | null } {
  if (result.kind === 'ready') return { status: 'ready', pageCount: result.pages.length, truncated: result.truncated };
  if (result.kind === 'failed') return { status: result.code, pageCount: null, truncated: null };
  return { status: result.kind, pageCount: null, truncated: null };
}

/** ustar 머리를 걸으며 p-*.png 항목 크기만 모은다(파서 상한과 무관한 실측용). */
function tarPageSizes(tar: Buffer): number[] {
  const sizes: number[] = [];
  for (let offset = 0; offset + 512 <= tar.length; ) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const name = header.subarray(0, 100).toString('latin1').replace(/\0.*$/s, '');
    const size = Number.parseInt(header.subarray(124, 136).toString('latin1').replace(/\0.*$/s, '').trim(), 8);
    if (name.startsWith('p-')) sizes.push(size);
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return sizes;
}

interface Measured {
  readonly result: ConversionResult;
  readonly ms: number;
  readonly maxPageBytes: number;
}

/** 운영 변환기(createDockerConverter) 그대로 1건 — run stdout을 옆에서 받아 쪽당 PNG 크기도 잰다. */
async function measure(config: PreviewConfig, bytes: Buffer, filter: PreviewFilter, signal: AbortSignal = new AbortController().signal): Promise<Measured> {
  const raw: Buffer[] = [];
  const tee = ((command, args, options) => {
    const child = nodeSpawn(command, [...args], options);
    if (args[0] === 'run') child.stdout?.on('data', (chunk: Buffer) => raw.push(chunk));
    return child;
  }) as SpawnFn;
  const started = performance.now();
  const result = await createDockerConverter(config, { spawn: tee })({ bytes, filter }, signal);
  return { result, ms: Math.round(performance.now() - started), maxPageBytes: Math.max(0, ...tarPageSizes(Buffer.concat(raw))) };
}

/**
 * 운영과 같은 `docker run` 플래그(dockerRunArgs 그대로)로 이미지 안에서 셸 한 줄을 돌린다 — 컨테이너 안 표식 파일·네트워크 장치처럼
 * 운영 출력(tar)에 실리지 않는 것을 보기 위한 실측 전용 경로. 입력 폴더에는 in.bin(+ 선택 파일)만 둔다.
 */
async function inContainer(config: PreviewConfig, image: string, files: Readonly<Record<string, Buffer | string>>, script: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'ohmyslack-preview-'));
  try {
    const inDir = join(dir, 'in');
    await mkdir(inDir, { mode: 0o755 });
    for (const [name, data] of Object.entries(files)) {
      await mkdir(join(inDir, name, '..'), { recursive: true, mode: 0o755 });
      await writeFile(join(inDir, name), data, { mode: 0o644 });
    }
    await chmod(dir, 0o755);
    const name = `ohmyslack-preview-${randomBytes(16).toString('hex')}`;
    const base = dockerRunArgs({ name, inputDir: inDir, image, filter: 'docx' });
    // 진입점을 명시한다 — 대조 이미지(스파이크)는 ENTRYPOINT가 따로 있다(S3 이미지는 ENTRYPOINT [] 라 같은 동작).
    const at = base.indexOf(image);
    const args = [...base.slice(0, at), '--entrypoint', 'timeout', image, '-s', 'KILL', '60', 'sh', '-c', script];
    try {
      return execFileSync(config.dockerBin, args, { encoding: 'utf8', timeout: 90_000 }).trim();
    } catch (error) {
      const out = (error as { readonly stdout?: unknown }).stdout;
      return typeof out === 'string' ? out.trim() : '';
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function leftovers(config: PreviewConfig): string[] {
  return execFileSync(config.dockerBin, ['ps', '-a', '--filter', 'name=ohmyslack-preview-', '--format', '{{.Names}}'], { encoding: 'utf8' }).split('\n').filter(Boolean);
}

const CONVERT_AND_MARK = `/opt/docconv/preview.sh docx > /work/r.tar; tar -xOf /work/r.tar info | tr '\\n' ' '; echo; test -e ${MACRO_MARKER} && echo MACRO=RAN || echo MACRO=NONE`;
/** 변환 모드가 아니라 「열기」 모드(문서 이벤트가 도는 경로) + 위험 사용자 프로필. 20초 뒤 강제 종료. */
const OPEN_WITH_UNSAFE_PROFILE =
  'export HOME=/work/home; mkdir -p /work/home /work/src; cp -R /in/unsafe /work/profile; cp /in/in.bin /work/src/m.fodt; ' +
  'timeout -s KILL 20 soffice --headless --norestore --nologo --nolockcheck -env:UserInstallation=file:///work/profile /work/src/m.fodt >/dev/null 2>&1; ' +
  `test -e ${MACRO_MARKER} && echo MACRO=RAN || echo MACRO=NONE`;

/** 컨테이너 안 표식 파일 목록을 한 줄로 — 생긴 것만 `RAN:<경로>`, 없으면 `MARKS=0`. */
const markerProbe = (markers: readonly string[]): string =>
  `n=0; for m in ${markers.join(' ')}; do if test -e "$m"; then echo "RAN:$m"; n=1; fi; done; [ $n = 0 ] && echo MARKS=0`;

/** 변환 모드: 운영 preview.sh 그대로(서버가 고르는 고정 필터) + 표식 확인. */
const convertVba = (filter: 'xlsm' | 'docm', markers: readonly string[]): string =>
  `/opt/docconv/preview.sh ${filter} > /work/r.tar; tar -xOf /work/r.tar info | tr '\\n' ' '; echo; ${markerProbe(markers)}`;

/** 열기 모드(문서 이벤트가 도는 경로) + 위험 사용자 프로필(VBA 가져오기·실행 켬). 25초 뒤 강제 종료. */
const openVba = (ext: 'xlsm' | 'docm', markers: readonly string[]): string =>
  `export HOME=/work/home; mkdir -p /work/home /work/src; cp -R /in/unsafe /work/profile; cp /in/in.bin /work/src/m.${ext}; ` +
  `timeout -s KILL 25 soffice --headless --norestore --nologo --nolockcheck -env:UserInstallation=file:///work/profile /work/src/m.${ext} >/dev/null 2>&1; ${markerProbe(markers)}`;

/**
 * 적재 형태 확인: 운영 프로필 틀(또는 위험 프로필)로 ODF로 내보내 base64 한 줄로 받는다 — 문서 Basic 라이브러리에 VBA가 어떤 모양으로 들어갔는지 본다.
 * profile: 'image' = 이미지의 운영 프로필 틀, 'unsafe' = /in/unsafe.
 */
const exportOdf = (ext: 'xlsm' | 'docm', profile: 'image' | 'unsafe'): string => {
  const to = ext === 'xlsm' ? 'ods' : 'odt';
  const source = profile === 'image' ? '/opt/docconv/profile' : '/in/unsafe';
  return (
    `export HOME=/work/home; mkdir -p /work/home /work/src /work/x; cp -R ${source} /work/profile; cp /in/in.bin /work/src/m.${ext}; ` +
    `timeout -s KILL 40 soffice --headless --norestore --nologo --nolockcheck -env:UserInstallation=file:///work/profile --convert-to ${to} --outdir /work/x /work/src/m.${ext} >/dev/null 2>&1; ` +
    `base64 /work/x/m.${to} | tr -d '\\n'`
  );
};

interface ZipEntry {
  readonly name: string;
  readonly method: number;
  readonly compressed: number;
  readonly local: number;
}

/**
 * zip 중앙 디렉터리 항목 목록. 빈 출력·EOCD 없음·중앙 디렉터리 서명 불일치·범위 밖이면 null —
 * 내보내기 실패(soffice 오류·강제 종료·결과 파일 없음 → base64 `''`)가 「항목 0」으로 읽히지 않게 한다.
 */
function centralDirectory(zip: Buffer): readonly ZipEntry[] | null {
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0 || eocd + 22 > zip.length) return null;
  const entries: ZipEntry[] = [];
  let at = zip.readUInt32LE(eocd + 16);
  for (let i = 0; i < zip.readUInt16LE(eocd + 10); i += 1) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== 0x02014b50) return null;
    const nameLength = zip.readUInt16LE(at + 28);
    entries.push({
      name: zip.subarray(at + 46, at + 46 + nameLength).toString('utf8'),
      method: zip.readUInt16LE(at + 10),
      compressed: zip.readUInt32LE(at + 20),
      local: zip.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return entries;
}

/** ODF(zip)에서 `Basic/` 아래 모듈 XML만 꺼낸다(라이브러리 목록 파일 제외). stored·deflate만 푼다. 유효 zip이 아니면 null. */
function basicModules(odf: Buffer): Map<string, string> | null {
  const entries = centralDirectory(odf);
  if (entries === null) return null;
  const modules = new Map<string, string>();
  for (const { name, method, compressed, local } of entries) {
    if (!/^Basic\/.+\.xml$/.test(name) || /script-l[bc]\.xml$/.test(name)) continue;
    const start = local + 30 + odf.readUInt16LE(local + 26) + odf.readUInt16LE(local + 28);
    const data = odf.subarray(start, start + compressed);
    modules.set(name, (method === 8 ? inflateRawSync(data) : data).toString('utf8'));
  }
  return modules;
}

/**
 * ODF로 내보내 「유효 zip + content.xml」을 먼저 단언한 뒤 Basic 모듈을 돌려준다 — 그 뒤의 「모듈 0」 단언이 내보내기 실패로 공허하게 통과하지 않는다.
 */
async function exportedModules(
  config: PreviewConfig,
  image: string,
  files: Readonly<Record<string, Buffer | string>>,
  ext: 'xlsm' | 'docm',
  profile: 'image' | 'unsafe',
): Promise<Map<string, string>> {
  const odf = Buffer.from(await inContainer(config, image, files, exportOdf(ext, profile)), 'base64');
  const label = `${ext} → ODF 내보내기(${image === config.image ? 'S3' : '대조'}, ${profile} 프로필)`;
  expect(centralDirectory(odf)?.map((entry) => entry.name) ?? [], `${label}: 유효 zip + content.xml`).toContain('content.xml');
  const modules = basicModules(odf);
  expect(modules, label).not.toBeNull();
  return modules ?? new Map();
}

/** 고정 패턴 바이트(xorshift32, 시드 고정) — 실행마다 같은 입력이라 결과가 재현된다. */
function patternBytes(length: number): Buffer {
  const out = Buffer.alloc(length);
  let x = 0x2545f491;
  for (let i = 0; i < length; i += 1) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    out[i] = x & 0xff;
  }
  return out;
}

describe.skipIf(!REAL)('Office 미리보기 실변환·보안 실측(PREVIEW_REAL=1)', () => {
  it('매크로: 열기 이벤트 Basic 매크로 문서를 변환해도 표식이 생기지 않고(ready 1쪽), 위험 사용자 프로필로 「열기」해도 잠금(finalized)이 이긴다', { timeout: 240_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const rows: string[] = ['| 경로 | 이미지 | 결과 |', '|---|---|---|'];
    const converted = await inContainer(config, config.image, { 'in.bin': macroFodt() }, CONVERT_AND_MARK);
    rows.push(`| 변환(preview.sh docx, 안전 프로필) | S3 | ${converted.replace(/\n/g, ' / ')} |`);
    expect(converted).toMatch(/^pdf=1 pages=1 encrypted=0/);
    expect(converted).toMatch(/MACRO=NONE$/);
    const opened = await inContainer(config, config.image, { 'in.bin': macroFodt(), 'unsafe/user/registrymodifications.xcu': UNSAFE_PROFILE_XCU }, OPEN_WITH_UNSAFE_PROFILE);
    rows.push(`| 열기 + 위험 사용자 프로필 | S3 | ${opened} |`);
    expect(opened).toBe('MACRO=NONE');
    const viaServer = await measure(config, macroFodt(), 'docx');
    rows.push(`| 운영 변환기(createDockerConverter) | S3 | ${summary(viaServer.result).status} ${summary(viaServer.result).pageCount ?? '-'}쪽 ${viaServer.ms}ms |`);
    expect(summary(viaServer.result)).toMatchObject({ status: 'ready', pageCount: 1 });
    expect(leftovers(config)).toEqual([]);
    process.stdout.write(`PREVIEW_REAL Office 매크로\n${rows.join('\n')}\n`);
  });

  it('VBA 게이트(ADR-005 §2-2): xlsm·docm 열기 이벤트 VBA는 S3 변환·위험 프로필 열기 모두 표식 0이고, S3 Calc는 VBA를 Rem 주석으로만 적재하며 S3 Writer는 docm VBA를 적재하지 않는다(유효 odt·Basic 0)', { timeout: 420_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const unsafe = { 'unsafe/user/registrymodifications.xcu': UNSAFE_VBA_PROFILE_XCU };
    const rows: string[] = ['| 표본 | 경로 | 이미지 | 결과 |', '|---|---|---|---|'];
    for (const [ext, bytes] of [['xlsm', vbaXlsm()], ['docm', vbaDocm()]] as const) {
      const markers = VBA_MARKERS[ext];
      // ① 변환 모드(운영 경로): ready 1쪽 + 표식 0 — 미실행이 「로드 실패」 덕이 아님을 ready로 함께 단언한다.
      const converted = await inContainer(config, config.image, { 'in.bin': bytes }, convertVba(ext, markers));
      rows.push(`| ${ext} | 변환(preview.sh ${ext}, 운영 프로필) | S3 | ${converted.replace(/\n/g, ' / ')} |`);
      expect(converted, ext).toMatch(/^pdf=1 pages=1 encrypted=0/);
      expect(converted, ext).toMatch(/MARKS=0$/);
      // ① 열기 모드 + 위험 사용자 프로필: finalized 잠금이 사용자 계층을 이겨 표식 0. 실행 가능한 표본인지는 아래 「대조」 it이 보인다.
      const opened = await inContainer(config, config.image, { 'in.bin': bytes, ...unsafe }, openVba(ext, markers));
      rows.push(`| ${ext} | 열기 + 위험 사용자 프로필 | S3 | ${opened} |`);
      expect(opened, ext).toBe('MARKS=0');
    }
    // ③ 적재 형태: S3 + 운영 프로필로 ods 내보내기 → Calc VBA 모듈은 Rem 주석(Executable=false)이고 Option VBASupport 없음.
    //    Calc Filter/Import/VBA/Load=false는 7.4.7 xlsm에 효과가 없다(SEC S3-SEC-01) — 실효 통제가 Executable=false임을 여기서 고정한다.
    const ods = await exportedModules(config, config.image, { 'in.bin': vbaXlsm() }, 'xlsm', 'image');
    const workbook = [...ods.entries()].find(([, xml]) => xml.includes('Workbook_Open'));
    rows.push(`| xlsm | ods 내보내기 Basic 모듈 | S3 | ${[...ods.keys()].join(', ') || '없음'} |`);
    expect(workbook, 'ods에 ThisWorkbook 모듈').toBeDefined();
    const source = workbook?.[1] ?? '';
    expect(source).not.toMatch(/Option VBASupport/);
    expect(source).toMatch(/Rem\s+Private Sub Workbook_Open\(\)/);
    expect(source).not.toMatch(/^\s*(Private )?Sub Workbook_Open\(\)/m);
    // docm: 유효 odt(content.xml)인데 Basic 모듈 0 — 같은 표본이 대조 이미지에서는 적재된다(「대조」 it).
    const odt = await exportedModules(config, config.image, { 'in.bin': vbaDocm() }, 'docm', 'image');
    rows.push(`| docm | odt 내보내기 Basic 모듈 | S3 | ${[...odt.keys()].join(', ') || '없음'} |`);
    expect([...odt.keys()]).toEqual([]);
    expect(leftovers(config)).toEqual([]);
    process.stdout.write(`PREVIEW_REAL Office VBA 게이트\n${rows.join('\n')}\n`);
  });

  it.skipIf(CONTROL_IMAGE === '')('대조(PREVIEW_CONTROL_IMAGE — 잠금 없는 같은 7.4.7): 위험 프로필 열기에서 Basic 매크로·xlsm VBA가 실행되고, ods는 Option VBASupport 1, docm odt에는 VBA 모듈이 적재된다 — S3 게이트 단언이 공허하지 않음', { timeout: 420_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const unsafe = { 'unsafe/user/registrymodifications.xcu': UNSAFE_VBA_PROFILE_XCU };
    const rows: string[] = ['| 표본 | 경로 | 이미지 | 결과 |', '|---|---|---|---|'];
    const macro = await inContainer(config, CONTROL_IMAGE, { 'in.bin': macroFodt(), 'unsafe/user/registrymodifications.xcu': UNSAFE_PROFILE_XCU }, OPEN_WITH_UNSAFE_PROFILE);
    rows.push(`| Basic 매크로 fodt | 열기 + 위험 사용자 프로필 | ${CONTROL_IMAGE} | ${macro} |`);
    expect(macro).toBe('MACRO=RAN');
    for (const [ext, bytes] of [['xlsm', vbaXlsm()], ['docm', vbaDocm()]] as const) {
      const markers = VBA_MARKERS[ext];
      const control = await inContainer(config, CONTROL_IMAGE, { 'in.bin': bytes, ...unsafe }, openVba(ext, markers));
      rows.push(`| ${ext} | 열기 + 위험 사용자 프로필 | ${CONTROL_IMAGE} | ${control.replace(/\n/g, ' ')} |`);
      // xlsm은 실행된다. docm은 7.4.7 Writer가 대조에서도 열기 이벤트를 부르지 않아 기록만(실행 경로 needs_validation) — 적재 대조는 아래 odt.
      if (ext === 'xlsm') expect(control.split('\n').sort()).toEqual(markers.map((m) => `RAN:${m}`).sort());
    }
    const ods = await exportedModules(config, CONTROL_IMAGE, { 'in.bin': vbaXlsm(), ...unsafe }, 'xlsm', 'unsafe');
    const workbook = [...ods.values()].find((xml) => xml.includes('Workbook_Open')) ?? '';
    rows.push(`| xlsm | ods 내보내기 Basic 모듈 | ${CONTROL_IMAGE} | Option VBASupport=${/Option VBASupport 1/.test(workbook) ? '있음' : '없음'} |`);
    expect(workbook).toMatch(/Option VBASupport 1/);
    const odt = await exportedModules(config, CONTROL_IMAGE, { 'in.bin': vbaDocm(), ...unsafe }, 'docm', 'unsafe');
    rows.push(`| docm | odt 내보내기 Basic 모듈 | ${CONTROL_IMAGE} | ${[...odt.keys()].join(', ') || '없음'} |`);
    expect(odt.size, 'docm odt Basic 모듈 ≥1(대조)').toBeGreaterThan(0);
    expect([...odt.values()].some((xml) => xml.includes('Document_Open')), 'Document_Open 적재(대조)').toBe(true);
    expect(leftovers(config)).toEqual([]);
    process.stdout.write(`PREVIEW_REAL Office 대조\n${rows.join('\n')}\n`);
  });

  it('외부 링크: 원격 그림·하이퍼링크 문서는 --network none에서 그림 자리만 비고 변환되며 컨테이너 네트워크 장치는 lo뿐이다', { timeout: 180_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const rows: string[] = ['| 표본 | 상태 | 쪽 | 시간(ms) |', '|---|---|---|---|'];
    for (const [name, bytes] of [['외부 링크 docx(INCLUDEPICTURE·하이퍼링크)', externalLinkDocx()], ['외부 그림 링크 fodt', externalLinkFodt()]] as const) {
      const m = await measure(config, bytes, 'docx');
      const s = summary(m.result);
      rows.push(`| ${name} | ${s.status} | ${s.pageCount ?? '-'} | ${m.ms} |`);
      expect(s.status, name).toBe('ready');
    }
    // 커널이 만든 터널 장치(sit0·tunl0 등)는 down으로 보이므로 「down이 아닌 장치」와 라우팅 표(기본 경로 포함) 행 수를 본다.
    const probe =
      '/opt/docconv/preview.sh docx > /work/r.tar; for d in /sys/class/net/*; do [ -f "$d/operstate" ] || continue; [ "$(cat "$d/operstate")" = down ] || printf "%s " "${d##*/}"; done; echo; ' +
      'echo "routes=$(tail -n +2 /proc/net/route | wc -l)"; (getent hosts example.com >/dev/null 2>&1 && echo DNS=OK) || echo DNS=FAIL';
    const net = await inContainer(config, config.image, { 'in.bin': externalLinkDocx() }, probe);
    rows.push(`| 컨테이너 네트워크(down 아닌 장치·라우팅 행·DNS) | ${net.replace(/\n/g, ' / ')} | | |`);
    expect(net).toBe('lo \nroutes=0\nDNS=FAIL');
    expect(leftovers(config)).toEqual([]);
    process.stdout.write(`PREVIEW_REAL Office 외부 링크\n${rows.join('\n')}\n`);
  });

  it('폭탄·암호: 압축 폭탄 docx·고정 패턴 바이트 docx·10,000쪽 PDF는 마감·메모리 안에서 끝나고 잔여 컨테이너 0, 암호 Office는 conversion_failed(★)', { timeout: 300_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const extra: Array<{ name: string; bytes: Buffer; filter: PreviewFilter; expect: readonly string[] }> = [];
    if (SAMPLES !== '') extra.push({ name: '암호 docx(msoffcrypto, 스파이크 표본)', bytes: await readFile(join(SAMPLES, 'bad', 'encrypted.docx')), filter: 'docx', expect: ['conversion_failed'] });
    const samples: Array<{ name: string; bytes: Buffer; filter: PreviewFilter; expect: readonly string[]; maxMs?: number }> = [
      { name: '압축 폭탄 docx(document.xml ≈1.5 GB)', bytes: zipBombDocx(), filter: 'docx', expect: ['conversion_failed', 'timeout'] },
      // 고정 패턴(시드 고정) — 실측 timeout(≈30초). 안쪽 마감 근처라 ready(20쪽)로 갈릴 수 있어 둘만 허용; 즉시 conversion_failed는 docx 경로 고장으로 본다.
      { name: '고정 패턴 바이트 200 KB(docx 필터 직접 — 업로드 판정은 415)', bytes: patternBytes(200_000), filter: 'docx', expect: ['timeout', 'ready'], maxMs: 35_000 },
      { name: '10,000쪽 PDF', bytes: pdfOf(10_000), filter: 'pdf', expect: ['ready'] },
      { name: '암호 OOXML(OLE EncryptionInfo·EncryptedPackage, 생성)', bytes: buildOle(encryptedTree()), filter: 'docx', expect: ['conversion_failed'] },
      ...extra,
    ];
    const rows: string[] = ['| 표본 | 입력 바이트 | 상태 | 쪽 | 시간(ms) | 잔여 컨테이너 |', '|---|---|---|---|---|---|'];
    for (const sample of samples) {
      const m = await measure(config, sample.bytes, sample.filter);
      const s = summary(m.result);
      const left = leftovers(config).length;
      rows.push(`| ${sample.name} | ${sample.bytes.length} | ${s.status} | ${s.pageCount ?? '-'}${s.truncated === true ? '(truncated)' : ''} | ${m.ms} | ${left} |`);
      expect(sample.expect, sample.name).toContain(s.status);
      expect(left, sample.name).toBe(0);
      if (sample.maxMs !== undefined) expect(m.ms, sample.name).toBeLessThan(sample.maxMs);
      if (s.status === 'ready') expect(s.pageCount).toBe(PREVIEW_MAX_PAGES);
    }
    expect((await readdir(tmpdir())).filter((n) => n.startsWith('ohmyslack-preview-'))).toEqual([]);
    process.stdout.write(`PREVIEW_REAL Office 폭탄·암호\n${rows.join('\n')}\n`);
  });

  it.skipIf(SAMPLES === '')('형식별 표: docx·doc·xlsx·xls·pptx·ppt × 소/중/대 — 상태·쪽수·시간·쪽당 최대 바이트', { timeout: 600_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const rows: string[] = ['| 표본 | 입력 바이트 | 상태 | 쪽 | 시간(ms) | 쪽당 최대 PNG 바이트 |', '|---|---|---|---|---|---|'];
    const kinds: Array<[string, PreviewFilter]> = [['doc', 'docx'], ['doc', 'doc'], ['sheet', 'xlsx'], ['sheet', 'xls'], ['deck', 'pptx'], ['deck', 'ppt']];
    for (const [stem, filter] of kinds) {
      for (const size of ['s', 'm', 'l']) {
        const name = `${stem}_${size}.${filter}`;
        const bytes = await readFile(join(SAMPLES, name));
        const m = await measure(config, bytes, filter);
        const s = summary(m.result);
        rows.push(`| ${name} | ${bytes.length} | ${s.status} | ${s.pageCount ?? '-'}${s.truncated === true ? '(truncated)' : ''} | ${m.ms} | ${m.maxPageBytes} |`);
        expect(s.status, name).toBe('ready');
      }
    }
    expect(leftovers(config)).toEqual([]);
    process.stdout.write(`PREVIEW_REAL Office 형식별\n${rows.join('\n')}\n`);
  });
});
