import { execFileSync, spawn as nodeSpawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { loadPreviewConfig, type PreviewConfig } from '../../src/modules/attachments/preview-config.js';
import { createDockerConverter, dockerRunArgs, type ConversionResult, type PreviewFilter, type SpawnFn } from '../../src/modules/attachments/preview-worker.js';
import { PREVIEW_MAX_PAGES } from '../../src/shared.js';
import { buildOle, encryptedTree } from './fixtures/ole-builder.js';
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
    if (CONTROL_IMAGE !== '') {
      // 대조: 잠금 없는 이미지에서는 같은 문서·같은 위험 프로필 열기가 매크로를 실행한다 — 표본이 유효함(공허한 PASS 아님)을 보인다.
      const control = await inContainer(config, CONTROL_IMAGE, { 'in.bin': macroFodt(), 'unsafe/user/registrymodifications.xcu': UNSAFE_PROFILE_XCU }, OPEN_WITH_UNSAFE_PROFILE);
      rows.push(`| 열기 + 위험 사용자 프로필(대조) | ${CONTROL_IMAGE} | ${control} |`);
      expect(control).toBe('MACRO=RAN');
    }
    const viaServer = await measure(config, macroFodt(), 'docx');
    rows.push(`| 운영 변환기(createDockerConverter) | S3 | ${summary(viaServer.result).status} ${summary(viaServer.result).pageCount ?? '-'}쪽 ${viaServer.ms}ms |`);
    expect(summary(viaServer.result)).toMatchObject({ status: 'ready', pageCount: 1 });
    expect(leftovers(config)).toEqual([]);
    process.stdout.write(`PREVIEW_REAL Office 매크로\n${rows.join('\n')}\n`);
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

  it('폭탄·암호: 압축 폭탄 docx·무작위 바이트 docx·10,000쪽 PDF는 마감·메모리 안에서 끝나고 잔여 컨테이너 0, 암호 Office는 conversion_failed(★)', { timeout: 300_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const extra: Array<{ name: string; bytes: Buffer; filter: PreviewFilter; expect: readonly string[] }> = [];
    if (SAMPLES !== '') extra.push({ name: '암호 docx(msoffcrypto, 스파이크 표본)', bytes: await readFile(join(SAMPLES, 'bad', 'encrypted.docx')), filter: 'docx', expect: ['conversion_failed'] });
    const samples: Array<{ name: string; bytes: Buffer; filter: PreviewFilter; expect: readonly string[] }> = [
      { name: '압축 폭탄 docx(document.xml ≈1.5 GB)', bytes: zipBombDocx(), filter: 'docx', expect: ['conversion_failed', 'timeout'] },
      { name: '무작위 바이트 200 KB(docx 필터 직접 — 업로드 판정은 415)', bytes: randomBytes(200_000), filter: 'docx', expect: ['timeout'] },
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
