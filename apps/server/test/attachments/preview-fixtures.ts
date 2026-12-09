import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { png } from './att-harness.js';

/** 미리보기 테스트 공통: 가짜 변환기 출력(ustar)·PNG·합성 PDF(다쪽·사용자 암호·소유자 암호만). 새 의존성 0. */
export interface TarEntry {
  readonly name: string;
  readonly data?: Buffer;
  /** ustar typeflag(기본 '0' 일반 파일). '2' 심볼릭 링크, '5' 디렉터리, '6' FIFO 등. */
  readonly type?: string;
  readonly linkname?: string;
}

function field(header: Buffer, offset: number, length: number, value: string): void {
  header.write(value.slice(0, length), offset, length, 'latin1');
}

/** GNU tar `--format=ustar`와 같은 머리(체크섬 포함) + 끝 블록 2개. */
export function tarOf(entries: readonly TarEntry[]): Buffer {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    const data = entry.data ?? Buffer.alloc(0);
    const header = Buffer.alloc(512);
    field(header, 0, 100, entry.name);
    field(header, 100, 8, '0000600\0');
    field(header, 108, 8, '0023421\0');
    field(header, 116, 8, '0023421\0');
    field(header, 124, 12, `${data.length.toString(8).padStart(11, '0')}\0`);
    field(header, 136, 12, '15117353562\0');
    field(header, 148, 8, '        ');
    field(header, 156, 1, entry.type ?? '0');
    field(header, 157, 100, entry.linkname ?? '');
    field(header, 257, 6, 'ustar\0');
    field(header, 263, 2, '00');
    let sum = 0;
    for (const byte of header) sum += byte;
    field(header, 148, 8, `${sum.toString(8).padStart(6, '0')}\0 `);
    parts.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

export function infoOf(pages: string, encrypted = 0, pdf = 1): Buffer {
  return Buffer.from(`pdf=${pdf}\npages=${pages}\nencrypted=${encrypted}\n`, 'latin1');
}

/** 컨테이너 정상 출력: info + p-1..p-n(PNG 폭·높이 지정). */
export function converterOutput(count: number, reported: string = String(count), size: { width: number; height: number } = { width: 1131, height: 1600 }): Buffer {
  const pages = Array.from({ length: count }, (_, i) => ({ name: `p-${i + 1}.png`, data: png(size.width, size.height) }));
  return tarOf([{ name: 'info', data: infoOf(reported) }, ...pages]);
}

/* ── 합성 PDF ─────────────────────────────────────────────────────────────── */

const PAD = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex');

function rc4(key: Buffer, data: Buffer): Buffer {
  const s = Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i += 1) {
    j = (j + (s[i] ?? 0) + (key[i % key.length] ?? 0)) & 0xff;
    [s[i], s[j]] = [s[j] ?? 0, s[i] ?? 0];
  }
  const out = Buffer.alloc(data.length);
  let i = 0;
  j = 0;
  for (let k = 0; k < data.length; k += 1) {
    i = (i + 1) & 0xff;
    j = (j + (s[i] ?? 0)) & 0xff;
    [s[i], s[j]] = [s[j] ?? 0, s[i] ?? 0];
    out[k] = (data[k] ?? 0) ^ (s[((s[i] ?? 0) + (s[j] ?? 0)) & 0xff] ?? 0);
  }
  return out;
}

const md5 = (...parts: Buffer[]): Buffer => createHash('md5').update(Buffer.concat(parts)).digest();
const padded = (password: string): Buffer => Buffer.concat([Buffer.from(password, 'latin1'), PAD]).subarray(0, 32);

/** 표준 보안 처리기 V1·R2(40비트 RC4) 사전 — 내용 스트림·문자열이 없는 문서라 객체 암호화는 필요 없다. */
function encryptDict(user: string, owner: string, id: Buffer): string {
  const o = rc4(md5(padded(owner)).subarray(0, 5), padded(user));
  const p = Buffer.alloc(4);
  p.writeInt32LE(-4);
  const key = md5(padded(user), o, p, id).subarray(0, 5);
  const u = rc4(key, PAD);
  return `<< /Filter /Standard /V 1 /R 2 /O <${o.toString('hex')}> /U <${u.toString('hex')}> /P -4 >>`;
}

/** 빈 쪽 `pages`개짜리 PDF. `encrypt`가 있으면 표준 보안 처리기(user 비면 소유자 암호만 = 암호 없이 열림). */
export function pdfOf(pages: number, encrypt?: { readonly user: string; readonly owner: string }): Buffer {
  const id = Buffer.from('0123456789abcdef0123456789abcdef', 'hex');
  const objects: string[] = [];
  const kids = Array.from({ length: pages }, (_, i) => `${i + 3} 0 R`).join(' ');
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
  for (let i = 0; i < pages; i += 1) objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>');
  if (encrypt !== undefined) objects.push(encryptDict(encrypt.user, encrypt.owner, id));
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  const enc = encrypt === undefined ? '' : ` /Encrypt ${objects.length} 0 R`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /ID [<${id.toString('hex')}> <${id.toString('hex')}>]${enc} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

/** PDF 머리만 있고 나머지는 쓰레기(손상 PDF). 업로드 판정은 통과한다(%PDF- 매직). */
export function corruptPdf(): Buffer {
  return Buffer.concat([Buffer.from('%PDF-1.4\n', 'latin1'), Buffer.alloc(4096, 0x5a)]);
}

/** 객체 목록 → PDF(xref 포함). 스트림 객체는 { dict, data }로 받는다. */
function pdfFromObjects(objects: readonly (string | { readonly dict: string; readonly data: Buffer })[]): Buffer {
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n', 'latin1')];
  let size = parts[0]?.length ?? 0;
  const offsets: number[] = [];
  const push = (b: Buffer): void => {
    parts.push(b);
    size += b.length;
  };
  objects.forEach((object, index) => {
    offsets.push(size);
    if (typeof object === 'string') push(Buffer.from(`${index + 1} 0 obj\n${object}\nendobj\n`, 'latin1'));
    else {
      push(Buffer.from(`${index + 1} 0 obj\n${object.dict.replace('>>', ` /Length ${object.data.length} >>`)}\nstream\n`, 'latin1'));
      push(object.data);
      push(Buffer.from('\nendstream\nendobj\n', 'latin1'));
    }
  });
  let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) tail += `${String(offset).padStart(10, '0')} 00000 n \n`;
  tail += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${size}\n%%EOF\n`;
  push(Buffer.from(tail, 'latin1'));
  return Buffer.concat(parts);
}

/** A4(595×842pt) 한 쪽 전체에 RGB 무작위 잡음 이미지 1장(고엔트로피 표본, SEC-01 실측). 잡음 해상도는 렌더 해상도(긴 변 1600) 이상 — 확대 보간으로 압축이 쉬워지지 않게. */
export function noisePdf(width = 1131, height = 1600, seed = 0x9e3779b9): Buffer {
  const pixels = Buffer.alloc(width * height * 3);
  let x = seed >>> 0;
  for (let i = 0; i < pixels.length; i += 1) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    pixels[i] = x & 0xff;
  }
  const content = Buffer.from('q 595 0 0 842 0 0 cm /Im1 Do Q', 'latin1');
  return pdfFromObjects([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>',
    { dict: '<< >>', data: content },
    { dict: `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode >>`, data: deflateSync(pixels) },
  ]);
}

/** A4 텍스트 문서(일반 표본): 쪽마다 Helvetica 10pt 60줄 + 표 선. */
export function textPdf(pages = 3): Buffer {
  const objects: (string | { readonly dict: string; readonly data: Buffer })[] = [];
  const kids = Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(' ');
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  for (let p = 0; p < pages; p += 1) {
    let text = 'BT /F1 10 Tf 12 TL 50 800 Td\n';
    for (let line = 0; line < 60; line += 1) text += `(Page ${p + 1} line ${line + 1}: The quick brown fox jumps over the lazy dog 0123456789 report summary.) '\n`;
    text += 'ET\n0.5 w 50 40 m 545 40 l S 50 30 495 770 re S\n';
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + p * 2} 0 R >>`);
    objects.push({ dict: '<< >>', data: Buffer.from(text, 'latin1') });
  }
  return pdfFromObjects(objects);
}
