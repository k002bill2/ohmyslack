/** 작성기 끌어다 놓기 파일 수집(브리프 composer-dnd 사양 2·3): 순수 함수. */
import { describe, expect, it } from 'vitest';
import { droppedFiles, hasDraggedFiles } from '../../../src/features/conversation/attachments/drop-files.js';

function file(name: string, type: string): File {
  return new File([new Uint8Array(4)], name, { type });
}

interface DropOpts {
  readonly files?: readonly File[];
  readonly items?: readonly (File | null)[];
  readonly text?: string;
}

/** jsdom에는 DataTransfer가 없어 모양만 흉내 낸다. */
function drop({ files = [], items = [], text = '' }: DropOpts) {
  return {
    files: [...files],
    items: [
      ...items.map((f) => ({ kind: 'file', type: f?.type ?? '', getAsFile: () => f })),
      ...(text === '' ? [] : [{ kind: 'string', type: 'text/plain', getAsFile: () => null }]),
    ],
    getData: (format: string) => (format === 'text/plain' ? text : ''),
  };
}

describe('hasDraggedFiles', () => {
  it('types에 Files가 있을 때만 true', () => {
    expect(hasDraggedFiles({ types: ['Files'] })).toBe(true);
    expect(hasDraggedFiles({ types: ['text/plain', 'Files'] })).toBe(true);
    expect(hasDraggedFiles({ types: ['text/plain', 'text/uri-list'] })).toBe(false);
    expect(hasDraggedFiles({ types: [] })).toBe(false);
    expect(hasDraggedFiles(null)).toBe(false);
  });
});

describe('droppedFiles', () => {
  it('files 우선', () => {
    const a = file('a.png', 'image/png');
    const b = file('b.png', 'image/png');
    expect(droppedFiles({ ...drop({ items: [b] }), files: [a] })).toEqual([a]);
  });

  it('files가 비면 items의 kind=file → getAsFile(null 제외)', () => {
    const b = file('b.pdf', 'application/pdf');
    expect(droppedFiles(drop({ items: [b, null] }))).toEqual([b]);
  });

  it('빈 드롭·null → null', () => {
    expect(droppedFiles(drop({}))).toBeNull();
    expect(droppedFiles(drop({ items: [null] }))).toBeNull();
    expect(droppedFiles(drop({ text: '안녕' }))).toBeNull();
    expect(droppedFiles(null)).toBeNull();
  });

  it('텍스트가 함께 있어도 파일 우선(붙여넣기의 텍스트 우선 규칙 미적용)', () => {
    const a = file('a.png', 'image/png');
    expect(droppedFiles(drop({ files: [a], text: '다른 글' }))).toEqual([a]);
  });

  it('이름이 없거나 확장자가 허용 밖인 허용 이미지는 image.<ext>로 이름만 바꾼다', () => {
    const [p] = droppedFiles(drop({ files: [file('', 'image/png')] })) ?? [];
    expect(p?.name).toBe('image.png');
    expect(p?.type).toBe('image/png');
    const [j] = droppedFiles(drop({ items: [file('clip', 'image/jpeg')] })) ?? [];
    expect(j?.name).toBe('image.jpg');
  });

  it('그 외 파일은 그대로', () => {
    const ok = file('cat.png', 'image/png');
    const zip = file('a.zip', 'application/zip');
    expect(droppedFiles(drop({ files: [ok, zip] }))).toEqual([ok, zip]);
  });
});
