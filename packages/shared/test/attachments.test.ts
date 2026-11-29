import { describe, expect, it } from 'vitest';
import { ATTACHMENT_ALL_MIMES, ATTACHMENT_FILE_MIMES, ATTACHMENT_TEXT_EXTENSIONS, ATTACHMENT_TEXT_MIMES, attachmentViewSchema, isAttachmentTextMime } from '../src/index.js';

/** 텍스트 계열 확장자 표(TRD §6-1-1 R3.6 + file-types-ext): 서버 판정·웹 accept가 같은 표를 쓰므로 표 자체의 불변식을 고정한다. */
const allExtensions = (): string[] => ATTACHMENT_TEXT_MIMES.flatMap((m) => [...ATTACHMENT_TEXT_EXTENSIONS[m]]);

describe('ATTACHMENT_TEXT_EXTENSIONS', () => {
  it('텍스트 계열 MIME마다 확장자가 1개 이상이고 표의 키 집합이 ATTACHMENT_TEXT_MIMES와 같다', () => {
    expect(Object.keys(ATTACHMENT_TEXT_EXTENSIONS).sort()).toEqual([...ATTACHMENT_TEXT_MIMES].sort());
    for (const m of ATTACHMENT_TEXT_MIMES) expect(ATTACHMENT_TEXT_EXTENSIONS[m].length).toBeGreaterThan(0);
  });

  it('한 확장자는 MIME 하나에만 대응하고 모두 소문자·점 없음', () => {
    const exts = allExtensions();
    expect(new Set(exts).size).toBe(exts.length);
    for (const e of exts) expect(e).toMatch(/^[a-z0-9]+$/);
  });

  it('새 MIME 4종의 확장자 대응', () => {
    expect(ATTACHMENT_TEXT_EXTENSIONS['text/html']).toEqual(['html', 'htm']);
    expect(ATTACHMENT_TEXT_EXTENSIONS['application/json']).toEqual(['json']);
    expect(ATTACHMENT_TEXT_EXTENSIONS['application/xml']).toEqual(['xml']);
    expect(ATTACHMENT_TEXT_EXTENSIONS['application/yaml']).toEqual(['yaml', 'yml']);
    expect(ATTACHMENT_TEXT_EXTENSIONS['text/plain'][0]).toBe('txt');
    expect(ATTACHMENT_TEXT_EXTENSIONS['text/plain']).toEqual(expect.arrayContaining(['log', 'py', 'ts', 'tsx', 'sh', 'sql', 'css', 'toml', 'conf']));
  });

  it('명시적 제외: svg·xhtml·env·실행 파일 확장자는 표에 없다', () => {
    const exts = new Set(allExtensions());
    for (const banned of ['svg', 'svgz', 'xhtml', 'xht', 'env', 'exe', 'bat', 'cmd', 'com', 'msi', 'app', 'dll', 'so', 'dylib', 'jar', 'ps1', 'vbs']) {
      expect(exts.has(banned), banned).toBe(false);
    }
  });

  it('새 MIME 4종은 파일 계열·projection enum에 포함되고 svg·xhtml MIME은 아니다', () => {
    for (const m of ['text/html', 'application/json', 'application/xml', 'application/yaml']) {
      expect(isAttachmentTextMime(m)).toBe(true);
      expect(ATTACHMENT_FILE_MIMES).toContain(m);
      expect(ATTACHMENT_ALL_MIMES).toContain(m);
    }
    for (const m of ['image/svg+xml', 'application/xhtml+xml', 'text/javascript', 'application/octet-stream']) {
      expect(isAttachmentTextMime(m)).toBe(false);
      expect(attachmentViewSchema.shape.mime.safeParse(m).success).toBe(false);
    }
  });
});
