import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { loadPreviewConfig } from '../../src/modules/attachments/preview-config.js';
import { PREVIEW_DEADLINE_MS, PREVIEW_PAGE_MAX_BYTES } from '../../src/shared.js';
import { hwpxOf, longHwpx } from './fixtures/hwpx-builder.js';
import { UNSAFE_PROFILE_XCU } from './preview-office-fixtures.js';
import { inContainer, leftovers, measure, summary } from './preview-real-harness.js';

/**
 * S4 실변환·보안 실측(`PREVIEW_REAL=1`일 때만 — CI 제외): 한글(HWP 5.x·HWPX, H2Orestart 0.9.0)·HTML(격리 PNG 렌더) + JRE가 더한 Java 스크립트 경로.
 * 필요: 로컬 Docker + S4 변환 이미지(`sh docker/docconv/build.sh`). 선택 env `PREVIEW_JAVA_CONTROL_IMAGE`(JRE·H2Orestart 포함·잠금 없는 스파이크 이미지 —
 * Java 이벤트 대조). 정본: TRD §6-1-2 (1)·(3)·S4 실측 절, THREAT_MODEL TM-ATT-07·12·13. 결과 표를 stdout에 남긴다.
 */
const REAL = process.env['PREVIEW_REAL'] === '1';
const JAVA_CONTROL_IMAGE = process.env['PREVIEW_JAVA_CONTROL_IMAGE'] ?? '';
/** 잠금 없는 같은 7.4.7(JRE 없음) — HTML StarBasic 대조(Office 실측의 PREVIEW_CONTROL_IMAGE와 같은 이미지). */
const CONTROL_IMAGE = process.env['PREVIEW_CONTROL_IMAGE'] ?? '';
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

/** HTML StarBasic 표식(컨테이너 tmpfs). 실행되면 생긴다. */
const HTML_MARKER = '/work/html-basic-marker';

/** 외부 리소스·스크립트를 모두 담은 HTML(TRD §6-1-2 (7) S4 실측 항목). 외부 주소는 예약 도메인(.invalid)만. */
function hostileHtml(): Buffer {
  return Buffer.from(
    '<!doctype html><html><head><meta charset="utf-8"><title>외부 리소스 표본</title>' +
      '<link rel="preconnect" href="https://tracker.example.invalid"><link rel="stylesheet" href="https://cdn.example.invalid/a.css">' +
      '<meta http-equiv="refresh" content="0;url=https://example.invalid/next"><script>document.write("SCRIPT-RAN")</script>' +
      `<script language="StarBasic" sdlibrary="Standard" sdmodule="Module1">\nSub Main\n Open "${HTML_MARKER}" For Output As #1\n Print #1, "ran"\n Close #1\nEnd Sub\n</script>` +
      '</head><body onload="Main()" sdonload="Main" language="StarBasic"><h1>HTML 렌더 표본 — 외부 리소스</h1>' +
      '<p>본문 한글 문단입니다. <a href="https://example.invalid/link">링크</a></p><img src="http://example.invalid/pixel.png" width="200" height="50" alt="외부 이미지">' +
      '<iframe src="https://example.invalid/frame" width="300" height="80"></iframe><table border="1"><tr><th>열1</th><th>열2</th></tr><tr><td>가</td><td>나</td></tr></table></body></html>',
    'utf8',
  );
}

/** EUC-KR 선언 HTML — 본문 「EUC-KR 표본: 한글 가나다」를 EUC-KR 바이트로(Node에는 EUC-KR 인코더가 없어 고정 바이트). */
function eucKrHtml(): Buffer {
  const head = Buffer.from('<html><head><meta http-equiv="Content-Type" content="text/html; charset=euc-kr"></head><body><p>EUC-KR ', 'latin1');
  // 「표본: 한글 가나다」 EUC-KR(KS X 1001) — iconv -f UTF-8 -t EUC-KR 결과.
  const body = Buffer.from('c7a5babb3a20c7d1b1db20b0a1b3aab4d9', 'hex');
  return Buffer.concat([head, body, Buffer.from('</p></body></html>', 'latin1')]);
}

/** UTF-8 BOM HTML(선언 없음). */
const bomHtml = (): Buffer => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<html><body><p>UTF-8 BOM 표본: 한글 라마바</p></body></html>', 'utf8')]);

/** `<body background="file://…">`(S4-SEC-01) 표본. 대상은 이미지에 들어 있는 공개 배포 파일(debian-logo.png, 48×48). bg=false면 같은 문서에서 속성만 뺀 대조. */
const bgHtml = (bg: false | string): Buffer =>
  Buffer.from(
    `<!doctype html><html><head><meta charset="utf-8"></head><body${bg === false ? '' : ` background="${bg}"`}><p>배경 이미지 표본</p></body></html>`,
    'utf8',
  );

/** 운영 preview.sh html 뒤 PDF 안 48×48 이미지(= debian-logo 타일) 수. */
const countLogoTiles = "/opt/docconv/preview.sh html > /work/r.tar; tar -xOf /work/r.tar info | tr '\\n' ' '; echo; pdfimages -list /work/pdf/in.pdf 2>/dev/null | grep -c ' 48 \\+48 '";

/** PDF 안 이미지 전체 수(크기 무관). */
const countAllImages = "pdfimages -list /work/pdf/in.pdf 2>/dev/null | tail -n +3 | wc -l | tr -d ' '";

/** HTML 변환 후 PDF 본문(pdftotext)과 표식·네트워크를 한 번에 본다 — 운영 preview.sh html 그대로. */
const convertHtmlProbe =
  `/opt/docconv/preview.sh html > /work/r.tar; tar -xOf /work/r.tar info | tr '\\n' ' '; echo; ` +
  'pdftotext -enc UTF-8 /work/pdf/in.pdf - 2>/dev/null | tr -s "\\n " "  " | head -c 300; echo; ' +
  `test -e ${HTML_MARKER} && echo MARK=RAN || echo MARK=NONE; ` +
  'for d in /sys/class/net/*; do [ -f "$d/operstate" ] || continue; [ "$(cat "$d/operstate")" = down ] || printf "%s " "${d##*/}"; done; echo; ' +
  'echo "routes=$(tail -n +2 /proc/net/route | wc -l)"; (getent hosts example.com >/dev/null 2>&1 && echo DNS=OK) || echo DNS=FAIL';

/** 열기 모드(문서 이벤트가 도는 경로) + 위험 사용자 프로필, HTML을 Writer로 가져온다. 25초 뒤 강제 종료. */
const openHtmlUnsafe =
  'export HOME=/work/home; mkdir -p /work/home /work/src; cp -R /in/unsafe /work/profile; cp /in/in.bin /work/src/m.html; ' +
  'timeout -s KILL 25 soffice --headless --norestore --nologo --nolockcheck -env:UserInstallation=file:///work/profile --infilter="HTML (StarWriter)" /work/src/m.html >/dev/null 2>&1; ' +
  `test -e ${HTML_MARKER} && echo MARK=RAN || echo MARK=NONE`;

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

describe.skipIf(!REAL)('HTML 렌더 미리보기 실변환(PREVIEW_REAL=1, S4 — 격리 PNG)', () => {
  it('외부 리소스·스크립트 포함 HTML·EUC-KR 선언·UTF-8 BOM — ready, 한글 본문 그대로, 실행 마감 안', { timeout: 240_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const samples = [
      { name: '외부 리소스·스크립트 HTML', bytes: hostileHtml(), text: '본문 한글 문단입니다' },
      { name: 'EUC-KR 선언 HTML', bytes: eucKrHtml(), text: 'EUC-KR 표본: 한글 가나다' },
      { name: 'UTF-8 BOM HTML', bytes: bomHtml(), text: 'UTF-8 BOM 표본: 한글 라마바' },
    ];
    const rows: string[] = ['| 표본 | 입력 바이트 | 상태 | 쪽 | 시간(ms) | 쪽당 최대 PNG 바이트 | PDF 본문(앞부분) |', '|---|---|---|---|---|---|---|'];
    for (const sample of samples) {
      const m = await measure(config, sample.bytes, 'html');
      const s = summary(m.result);
      const probe = await inContainer(config, config.image, { 'in.bin': sample.bytes }, convertHtmlProbe);
      const text = probe.split('\n')[1] ?? '';
      rows.push(`| ${sample.name} | ${sample.bytes.length} | ${s.status} | ${s.pageCount ?? '-'} | ${m.ms} | ${m.maxPageBytes} | ${text.slice(0, 60)} |`);
      expect(s.status, sample.name).toBe('ready');
      expect(m.ms, sample.name).toBeLessThan(PREVIEW_DEADLINE_MS);
      // 빈 쪽 회귀(기본 Writer/Web 경로 — PDF에는 글자가 있는데 PNG는 빈 A4, 실측 7,855 B) 방지: 한 줄짜리 표본도 13 KB 이상(실측).
      expect(m.maxPageBytes, sample.name).toBeGreaterThan(10_000);
      expect(text, sample.name).toContain(sample.text);
    }
    expect(leftovers(config)).toEqual([]);
    process.stdout.write(`PREVIEW_REAL HTML\n${rows.join('\n')}\n`);
  });

  it('HTML 보안: 변환 중 컨테이너 네트워크는 lo뿐·라우팅 0·DNS 실패(외부 연결 경로 0), StarBasic 스크립트 표식 0(변환·위험 프로필 열기)', { timeout: 240_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const rows: string[] = ['| 경로 | 이미지 | 결과 |', '|---|---|---|'];
    const probe = await inContainer(config, config.image, { 'in.bin': hostileHtml() }, convertHtmlProbe);
    const [info, text, mark, devices, routes, dns] = probe.split('\n');
    rows.push(`| 변환(preview.sh html) | S4 | ${info} / ${mark} / 장치 ${devices} / ${routes} / ${dns} |`);
    expect(info).toMatch(/^pdf=1 pages=1 encrypted=0/);
    expect(text).not.toContain('SCRIPT-RAN');
    expect([mark, devices, routes, dns]).toEqual(['MARK=NONE', 'lo ', 'routes=0', 'DNS=FAIL']);
    const files = { 'in.bin': hostileHtml(), 'unsafe/user/registrymodifications.xcu': UNSAFE_PROFILE_XCU };
    const opened = await inContainer(config, config.image, files, openHtmlUnsafe);
    rows.push(`| 열기 + 위험 사용자 프로필 | S4 | ${opened} |`);
    expect(opened).toBe('MARK=NONE');
    if (CONTROL_IMAGE !== '') {
      // 대조: 잠금 없는 같은 7.4.7 + 위험 프로필. S4 실측에서는 대조도 MARK=NONE — HTML 가져오기가 이 표본의 스크립트를 실행하지 않아 실행 경로 대조는 needs_validation(기록만).
      const control = await inContainer(config, CONTROL_IMAGE, files, openHtmlUnsafe);
      rows.push(`| 열기 + 위험 사용자 프로필(대조) | ${CONTROL_IMAGE} | ${control} |`);
    }
    expect(leftovers(config)).toEqual([]);
    process.stdout.write(`PREVIEW_REAL HTML 보안\n${rows.join('\n')}\n`);
  });

  it('S4-SEC-01 잔여: body background의 file:// 는 컨테이너 안 공개 이미지 파일을 PNG에 타일로 그린다(설정 차단 불가 — 비밀 이미지 0 불변식, 속성 없는 대조는 0)', { timeout: 180_000 }, async () => {
    const config = loadPreviewConfig(process.env);
    const rows: string[] = ['| 표본 | info | 48×48 타일 수 |', '|---|---|---|'];
    const [withBg, control, missing] = [
      await inContainer(config, config.image, { 'in.bin': bgHtml('file:///usr/share/pixmaps/debian-logo.png') }, countLogoTiles),
      await inContainer(config, config.image, { 'in.bin': bgHtml(false) }, countLogoTiles),
      await inContainer(config, config.image, { 'in.bin': bgHtml('file:///없는경로.png') }, `${countLogoTiles}; ${countAllImages}`),
    ];
    const [bgInfo = '', bgTiles = ''] = withBg.split('\n');
    const [ctlInfo = '', ctlTiles = ''] = control.split('\n');
    const [missInfo = '', missTiles = '', missImages = ''] = missing.split('\n');
    rows.push(`| background=file:// | ${bgInfo} | ${bgTiles} |`, `| 대조(속성 없음) | ${ctlInfo} | ${ctlTiles} |`, `| 대조(없는 경로, 전체 이미지 ${missImages}) | ${missInfo} | ${missTiles} |`);
    expect(missInfo).toMatch(/^pdf=1 pages=1 encrypted=0/);
    expect(bgInfo).toMatch(/^pdf=1 pages=1 encrypted=0/);
    expect(ctlInfo).toMatch(/^pdf=1 pages=1 encrypted=0/);
    // 사실 고정: 배경은 그려진다(잔여). 이 단언이 깨지면 LibreOffice 동작이 바뀐 것 — 문서(TRD (11)·TM-ATT-12·README)를 다시 맞춘다.
    expect(Number(bgTiles)).toBeGreaterThan(0);
    expect(Number(ctlTiles)).toBe(0);
    // 음성 대조(실측 2026-12-10): 없는 경로는 자리표시 래스터 없이 PDF 이미지 0 — 타일이 존재하는 파일에서만 나온다는 판별력.
    expect(Number(missTiles)).toBe(0);
    expect(Number(missImages)).toBe(0);
    expect(leftovers(config)).toEqual([]);
    process.stdout.write(`PREVIEW_REAL HTML file:// 배경\n${rows.join('\n')}\n`);
  });
});
