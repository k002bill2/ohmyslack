import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { loadPreviewConfig } from '../../src/modules/attachments/preview-config.js';
import { PREVIEW_DEADLINE_MS, PREVIEW_PAGE_MAX_BYTES } from '../../src/shared.js';
import { hwpxOf, longHwpx } from './fixtures/hwpx-builder.js';
import { UNSAFE_PROFILE_XCU } from './preview-office-fixtures.js';
import { inContainer, leftovers, measure, summary } from './preview-real-harness.js';

/**
 * S4 실변환·보안 실측(`PREVIEW_REAL=1`일 때만 — CI 제외): 한글(HWP 5.x·HWPX, H2Orestart 0.9.0) + JRE가 더한 Java 스크립트 경로.
 * HTML은 PNG 렌더를 폐기했다(ADR-005 §7 D1 원안 복귀) — 정화 실측·S4-SEC-01 해소 확인은 preview-html-real.unit.test.ts.
 * 필요: 로컬 Docker + S4 변환 이미지(`sh docker/docconv/build.sh`). 선택 env `PREVIEW_JAVA_CONTROL_IMAGE`(JRE·H2Orestart 포함·잠금 없는 스파이크 이미지 —
 * Java 이벤트 대조). 정본: TRD §6-1-2 (1)·(3)·S4 실측 절, THREAT_MODEL TM-ATT-07·12·13. 결과 표를 stdout에 남긴다.
 */
const REAL = process.env['PREVIEW_REAL'] === '1';
const JAVA_CONTROL_IMAGE = process.env['PREVIEW_JAVA_CONTROL_IMAGE'] ?? '';
const fixture = (name: string): Promise<Buffer> => readFile(new URL(`./fixtures/hwp/${name}`, import.meta.url));

/** HWP 5.x FileHeader(서명 32바이트 + 버전 4바이트 뒤 속성 4바이트)의 「암호 설정」 비트(bit 1)를 켠 사본 — 서명은 FileHeader 첫 미니 섹터 안이라 제자리 수정. */
function withEncryptedFlag(hwp: Buffer): Buffer {
  const out = Buffer.from(hwp);
  const at = out.indexOf(Buffer.from('HWP Document File', 'latin1'));
  if (at < 0) throw new Error('HWP 서명 없음');
  out[at + 36] = (out[at + 36] ?? 0) | 0x02;
  return out;
}

/** Java 예제 스크립트(JRE와 함께 들어오는 share/Scripts/java/HelloWorld)를 문서 열기 이벤트에 묶은 fodt — 실행되면 본문에 「Hello World」가 들어간다. */
function javaEventFodt(): Buffer {
  return Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
      'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:script="urn:oasis:names:tc:opendocument:xmlns:script:1.0" ' +
      'xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dom="http://www.w3.org/2001/xml-events" ' +
      'office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.text"><office:scripts><office:event-listeners>' +
      '<script:event-listener script:language="ooo:script" script:event-name="dom:load" ' +
      'xlink:href="vnd.sun.star.script:HelloWorld.HelloWorld.printHW?language=Java&amp;location=share" xlink:type="simple"/>' +
      '</office:event-listeners></office:scripts><office:body><office:text><text:p>Java 이벤트 시험 문서</text:p></office:text></office:body></office:document>',
    'utf8',
  );
}

/** 변환 모드로 PDF를 만들고 본문의 「Hello World」 수를 센다(0 = Java 스크립트 미실행). profile: 이미지 틀 또는 /in/unsafe(위험 프로필). */
const convertAndCountHello = (profile: 'image' | 'unsafe'): string =>
  `export HOME=/work/home; mkdir -p /work/home /work/src /work/pdf; cp -R ${profile === 'image' ? '/opt/docconv/profile' : '/in/unsafe'} /work/profile; ` +
  'cp /in/in.bin /work/src/m.fodt; timeout -s KILL 60 soffice --headless --norestore --nologo --nolockcheck -env:UserInstallation=file:///work/profile ' +
  '--convert-to pdf --outdir /work/pdf /work/src/m.fodt >/dev/null 2>&1; test -f /work/pdf/m.pdf && echo PDF=1 || echo PDF=0; ' +
  'echo "HELLO=$(pdftotext /work/pdf/m.pdf - 2>/dev/null | grep -c "Hello World")"';

describe.skipIf(!REAL)('한글(HWP·HWPX) 미리보기 실변환(PREVIEW_REAL=1, S4)', () => {
  it('HWPX(생성)·HWP 5.x(hwplib 공개 표본) — 운영 변환기로 ready, 실행 마감 35초·쪽 상한 안, 잔여 컨테이너 0', { timeout: 300_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const samples = [
      { name: 'HWPX 생성 2문단', bytes: hwpxOf(['한글 미리보기 표본 — 가나다라마바사', 'HWPX 생성 표본 2문단: 아자차카타파하']), filter: 'hwpx' as const },
      { name: 'HWPX 생성 긴 문서(문단 400)', bytes: longHwpx(400), filter: 'hwpx' as const },
      { name: 'HWP 5.x target.hwp(Scripts 저장소 포함)', bytes: await fixture('target.hwp'), filter: 'hwp' as const },
      { name: 'HWP 5.x footnote.hwp(각주·미주)', bytes: await fixture('footnote.hwp'), filter: 'hwp' as const },
    ];
    const rows: string[] = ['| 표본 | 입력 바이트 | 상태 | 쪽 | 시간(ms) | 쪽당 최대 PNG 바이트 |', '|---|---|---|---|---|---|'];
    for (const sample of samples) {
      const m = await measure(config, sample.bytes, sample.filter);
      const s = summary(m.result);
      rows.push(`| ${sample.name} | ${sample.bytes.length} | ${s.status} | ${s.pageCount ?? '-'}${s.truncated === true ? '(truncated)' : ''} | ${m.ms} | ${m.maxPageBytes} |`);
      expect(s.status, sample.name).toBe('ready');
      expect(m.ms, sample.name).toBeLessThan(PREVIEW_DEADLINE_MS);
      expect(m.maxPageBytes, sample.name).toBeLessThanOrEqual(PREVIEW_PAGE_MAX_BYTES);
    }
    expect(leftovers(config)).toEqual([]);
    process.stdout.write(`PREVIEW_REAL HWP·HWPX\n${rows.join('\n')}\n`);
  });

  it('메모리 피크(cgroup memory.peak): HWP·HWPX 변환은 JVM 기동 포함 --memory 1g 안에서 끝난다', { timeout: 180_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const rows: string[] = ['| 표본 | 결과 | memory.peak(B) | memory.max |', '|---|---|---|---|'];
    const samples = [
      { name: 'HWPX 생성 긴 문서(문단 400)', bytes: longHwpx(400), filter: 'hwpx' },
      { name: 'HWP 5.x target.hwp', bytes: await fixture('target.hwp'), filter: 'hwp' },
    ] as const;
    for (const sample of samples) {
      const out = await inContainer(config, config.image, { 'in.bin': sample.bytes }, `/opt/docconv/preview.sh ${sample.filter} > /work/r.tar; tar -xOf /work/r.tar info | tr '\\n' ' '; echo; cat /sys/fs/cgroup/memory.peak; cat /sys/fs/cgroup/memory.max`);
      const [info = '', peak = '', max = ''] = out.split('\n');
      rows.push(`| ${sample.name} | ${info.trim()} | ${peak} | ${max} |`);
      expect(info, sample.name).toMatch(/^pdf=1 pages=\d+ encrypted=0/);
      expect(Number(peak), sample.name).toBeLessThan(1024 ** 3);
    }
    expect(leftovers(config)).toEqual([]);
    process.stdout.write(`PREVIEW_REAL HWP 메모리\n${rows.join('\n')}\n`);
  });

  it('암호 표시 HWP·잘린 HWP·잘린 HWPX는 conversion_failed(★ — Office 암호와 같은 신호)이고 잔여 컨테이너 0', { timeout: 240_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const target = await fixture('target.hwp');
    const hwpx = hwpxOf(['잘린 HWPX 표본']);
    const samples = [
      { name: '암호 설정 비트 HWP(target.hwp 변형)', bytes: withEncryptedFlag(target), filter: 'hwp' as const },
      { name: '잘린 HWP(앞 60%)', bytes: target.subarray(0, Math.floor(target.length * 0.6)), filter: 'hwp' as const },
      { name: '잘린 HWPX(앞 60%)', bytes: hwpx.subarray(0, Math.floor(hwpx.length * 0.6)), filter: 'hwpx' as const },
    ];
    const rows: string[] = ['| 표본 | 상태 | 시간(ms) | 잔여 컨테이너 |', '|---|---|---|---|'];
    for (const sample of samples) {
      const m = await measure(config, sample.bytes, sample.filter);
      const s = summary(m.result);
      rows.push(`| ${sample.name} | ${s.status} | ${m.ms} | ${leftovers(config).length} |`);
      expect(s.status, sample.name).toBe('conversion_failed');
      expect(leftovers(config), sample.name).toEqual([]);
    }
    process.stdout.write(`PREVIEW_REAL HWP 암호·손상\n${rows.join('\n')}\n`);
  });

  it('JRE가 더한 Java 스크립트 경로: 열기 이벤트에 묶은 Java 예제 스크립트는 S4 변환(운영 프로필·위험 프로필)에서 실행되지 않는다(본문 「Hello World」 0)', { timeout: 240_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const rows: string[] = ['| 경로 | 이미지 | 결과 |', '|---|---|---|'];
    const files = { 'in.bin': javaEventFodt(), 'unsafe/user/registrymodifications.xcu': UNSAFE_PROFILE_XCU };
    for (const profile of ['image', 'unsafe'] as const) {
      const out = await inContainer(config, config.image, files, convertAndCountHello(profile));
      rows.push(`| 변환 + ${profile === 'image' ? '운영 프로필' : '위험 사용자 프로필'} | S4 | ${out.replace(/\n/g, ' ')} |`);
      expect(out, profile).toBe('PDF=1\nHELLO=0');
    }
    if (JAVA_CONTROL_IMAGE !== '') {
      // 대조(잠금 없는 JRE 이미지 + 위험 프로필): 7.4.7 변환 모드가 열기 이벤트를 부르는지 기록만 한다(docm과 같은 이유로 실행 경로 대조는 결과에 따라 needs_validation).
      const control = await inContainer(config, JAVA_CONTROL_IMAGE, files, convertAndCountHello('unsafe'));
      rows.push(`| 변환 + 위험 사용자 프로필(대조) | ${JAVA_CONTROL_IMAGE} | ${control.replace(/\n/g, ' ')} |`);
    }
    expect(leftovers(config)).toEqual([]);
    process.stdout.write(`PREVIEW_REAL Java 스크립트 경로\n${rows.join('\n')}\n`);
  });
});
