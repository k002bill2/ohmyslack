/**
 * file-types-ext(TRD §6-1-1 R3.6 확장, UI_STATES §2-13): 텍스트 계열 HTML·JSON·XML·YAML·코드의 accept·표지·타일 글자.
 * 타일 글자는 서버 판정 mime의 대표 확장자가 아니라, 실제 파일명 확장자가 그 mime의 허용 확장자면 그 확장자다.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ATTACHMENT_TEXT_EXTENSIONS, ATTACHMENT_TEXT_MIMES, type AttachmentView } from '../../../../../packages/shared/src/index.js';
import { DocumentAttachment } from '../../../src/features/conversation/attachments/DocumentAttachment.js';
import { FILE_TILE_TONES } from '../../../src/features/conversation/attachments/FileKindTile.js';
import { COMPOSER_ACCEPT, composerDocumentKind, composerFileKind, documentFormat, documentKindLabel } from '../../../src/features/conversation/attachments/file-kinds.js';
import { ATTACHMENT_COPY, DOCUMENT_KIND_COPY } from '../../../src/ui/copy.js';

afterEach(cleanup);

const accepted = new Set(COMPOSER_ACCEPT.split(','));

describe('FR-OPS-09 작성기 accept·형식(file-types-ext)', () => {
  it('accept에 shared 텍스트 계열 표의 모든 확장자가 자동 반영된다', () => {
    for (const m of ATTACHMENT_TEXT_MIMES) for (const e of ATTACHMENT_TEXT_EXTENSIONS[m]) expect(accepted.has(`.${e}`), e).toBe(true);
    for (const e of ['.html', '.htm', '.json', '.xml', '.yaml', '.yml', '.log', '.py', '.tsx', '.conf']) expect(accepted.has(e), e).toBe(true);
  });

  it('svg·xhtml·env·실행 파일은 accept에 없고 작성기에서 허용 밖(null)', () => {
    for (const e of ['svg', 'xhtml', 'env', 'exe', 'bat']) {
      expect(accepted.has(`.${e}`), e).toBe(false);
      expect(composerFileKind(`a.${e}`), e).toBeNull();
    }
    expect(composerFileKind('.env')).toBeNull();
  });

  it.each([
    ['page.html', 'html'],
    ['page.HTM', 'html'],
    ['data.json', 'json'],
    ['feed.xml', 'xml'],
    ['ci.yml', 'yaml'],
    ['conf.yaml', 'yaml'],
    ['memo.txt', 'txt'],
    ['server.log', 'txt'],
    ['report.py', 'code'],
    ['app.tsx', 'code'],
    ['style.css', 'code'],
    ['nginx.conf', 'code'],
  ] as const)('작성기 칩 %s → kind %s', (name, kind) => {
    expect(composerFileKind(name)).toBe('document');
    expect(composerDocumentKind(name)).toBe(kind);
  });

  it('새 형식 표지 문구와 허용 형식 안내 문구', () => {
    expect(DOCUMENT_KIND_COPY).toMatchObject({ html: 'HTML', json: 'JSON', xml: 'XML', yaml: 'YAML', code: '코드' });
    for (const label of ['TXT', 'MD', 'CSV', 'HTML', 'JSON', 'XML', 'YAML', '코드']) expect(ATTACHMENT_COPY.unsupported).toContain(label);
  });

  it('새 형식은 기존 색조(neutral)만 쓴다', () => {
    for (const k of ['html', 'json', 'xml', 'yaml', 'code'] as const) expect(FILE_TILE_TONES[k]).toBe('neutral');
  });
});

describe('FR-OPS-09 메시지 첨부 형식·타일 글자(파일명 확장자 우선)', () => {
  it.each([
    ['text/plain', 'report.py', 'code', 'py', '코드'],
    ['text/plain', 'server.log', 'txt', 'log', 'TXT'],
    ['text/plain', 'memo.txt', 'txt', 'txt', 'TXT'],
    ['text/html', 'page.htm', 'html', 'htm', 'HTML'],
    ['text/html', 'page.html', 'html', 'html', 'HTML'],
    ['application/yaml', 'ci.yml', 'yaml', 'yml', 'YAML'],
    ['application/json', 'data.json', 'json', 'json', 'JSON'],
    ['application/xml', 'feed.xml', 'xml', 'xml', 'XML'],
    // 파일명 확장자가 그 mime의 허용 확장자가 아니면(또는 파일명 없음) 대표 확장자로 돌아간다.
    ['text/html', 'weird.py', 'html', 'html', 'HTML'],
    ['text/plain', null, 'txt', 'txt', 'TXT'],
    ['application/pdf', 'a.txt', 'pdf', 'pdf', 'PDF'],
  ] as const)('%s + %s → kind %s, ext %s, 표지 %s', (mime, filename, kind, ext, label) => {
    expect(documentFormat(mime, filename)).toEqual({ kind, ext });
    expect(documentKindLabel(mime, filename)).toBe(label);
  });

  it('문서 행 타일: report.py → PY, page.htm → HTM, 표지 「코드」·「HTML」', () => {
    const base: AttachmentView = { id: '00000000-0000-4000-8000-000000000001', mime: 'text/plain', byte_size: 10, expires_at: '2099-01-01T00:00:00.000Z', expired: false, filename: 'report.py', has_macros: false };
    const py = render(<DocumentAttachment attachment={base} />);
    expect(py.container.querySelector('.file-kind-tile')?.textContent).toBe('PY');
    expect(py.container.querySelector('.doc-kind')?.textContent).toBe('코드');
    cleanup();
    const htm = render(<DocumentAttachment attachment={{ ...base, mime: 'text/html', filename: 'page.htm' }} />);
    expect(htm.container.querySelector('.file-kind-tile')?.textContent).toBe('HTM');
    expect(htm.container.querySelector('.doc-kind')?.textContent).toBe('HTML');
  });
});
