// @vitest-environment node
/** QA r2 D1: 작성기 문서 칩 — 확장자부는 줄지 않고, 「첨부 제거」는 글자 단위로 세로 줄바꿈되지 않는다(jsdom은 CSS 미적용 — 규칙으로 본다). */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../../../src/features/conversation/attachments/attachments.css', import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\s+/g, ' ');

/** 선택자 목록에 `sel`이 독립 항목으로 들어 있는 규칙 본문(미디어 쿼리 밖·안 모두). */
const rule = (sel: string) =>
  [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((m) => (m[1] ?? '').split(',').some((s) => s.trim() === sel))
    .map((m) => m[2] ?? '')
    .join(';');

describe('QA r2 D1 작성기 문서 칩 CSS', () => {
  it('파일명 상자: flex + min-width 0(이름부만 줄어든다)', () => {
    expect(rule('.composer-chip-name')).toMatch(/display: flex/);
    expect(rule('.composer-chip-name')).toMatch(/min-width: 0/);
  });
  it('이름부: 한 줄 말줄임', () => {
    const body = rule('.composer-chip-name-stem');
    expect(body).toMatch(/min-width: 0/);
    expect(body).toMatch(/overflow: hidden/);
    expect(body).toMatch(/text-overflow: ellipsis/);
    expect(body).toMatch(/white-space: nowrap/);
  });
  it('확장자부: 줄지 않음(flex none + nowrap)', () => {
    expect(rule('.composer-chip-name-ext')).toMatch(/flex: none/);
    expect(rule('.composer-chip-name-ext')).toMatch(/white-space: nowrap/);
  });
  it('「첨부 제거」·크기·업로드 중 표시: 줄지 않고 줄바꿈하지 않음', () => {
    for (const sel of ['.composer-chip .msg-action', '.composer-chip-size', '.composer-chip-state']) {
      expect(rule(sel), sel).toMatch(/flex: none/);
      expect(rule(sel), sel).toMatch(/white-space: nowrap/);
    }
  });
});

/** `@media (pointer: fine) and (width > 640px)` 블록 안의 `sel` 규칙 본문. */
const fineRule = (sel: string) => {
  const start = css.indexOf('@media (pointer: fine) and (width > 640px)');
  if (start < 0) return '';
  const open = css.indexOf('{', start);
  let depth = 0;
  let end = open;
  for (; end < css.length; end += 1) {
    if (css[end] === '{') depth += 1;
    if (css[end] === '}') depth -= 1;
    if (depth === 0) break;
  }
  return [...css.slice(open + 1, end).matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((m) => (m[1] ?? '').split(',').some((s) => s.trim() === sel))
    .map((m) => m[2] ?? '')
    .join(';');
};
/** 미디어 쿼리 밖(최상위) 규칙 본문만. */
const topRule = (sel: string) => {
  const withoutMedia = css.replace(/@media[^{]*\{(?:[^{}]*\{[^}]*\})*[^{}]*\}/g, '');
  return [...withoutMedia.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((m) => (m[1] ?? '').split(',').some((s) => s.trim() === sel))
    .map((m) => m[2] ?? '')
    .join(';');
};

describe('chip-polish ★alt-A 작성기 칩 CSS', () => {
  it('칩 테두리는 장식선 1px --border-subtle, 면 --bg-app, 최소 높이 50px 식', () => {
    const body = topRule('.composer-chip');
    expect(body).toMatch(/border: 1px solid var\(--border-subtle\)/);
    expect(body).toMatch(/background: var\(--bg-app\)/);
    expect(body).toMatch(/gap: var\(--space-3\)/);
    expect(body).toMatch(/min-height: calc\(2\.5rem \+ 2 \* var\(--space-1\) \+ 2px\)/);
  });
  it('칩 사이 간격: 행 --space-2 · 열 --space-3', () => {
    expect(topRule('.composer-chips')).toMatch(/gap: var\(--space-2\) var\(--space-3\)/);
  });
  it('실패 칩은 --danger-solid 테두리(유지)', () => {
    expect(topRule('.composer-chip-failed')).toMatch(/border-color: var\(--danger-solid\)/);
  });
  it('제거 버튼: UA 모양 없음, 기본(터치·≤640) 44×44, 투명 면·--text-muted', () => {
    const body = topRule('.composer-chip .msg-action');
    expect(body).toMatch(/appearance: none/);
    expect(body).toMatch(/width: 44px/);
    expect(body).toMatch(/height: 44px/);
    expect(body).toMatch(/border: 0/);
    expect(body).toMatch(/background: transparent/);
    expect(body).toMatch(/color: var\(--text-muted\)/);
    expect(topRule('.composer-chip .msg-action:hover')).toMatch(/background: var\(--bg-hover-strong\)/);
    expect(topRule('.composer-chip .msg-action:hover')).toMatch(/color: var\(--text\)/);
  });
  it('제거 버튼: 정밀 포인터·641px 이상 32×32', () => {
    const body = fineRule('.composer-chip .msg-action');
    expect(body).toMatch(/width: 32px/);
    expect(body).toMatch(/height: 32px/);
  });
  it('「다시 시도」: 고스트 텍스트 버튼(appearance none·투명·border 0·--text-sm, 기본 44px·정밀 32px)', () => {
    const body = topRule('.composer-attach-error .msg-action');
    expect(body).toMatch(/appearance: none/);
    expect(body).toMatch(/background: transparent/);
    expect(body).toMatch(/border: 0/);
    expect(body).toMatch(/font-size: var\(--text-sm\)/);
    expect(body).toMatch(/border-radius: var\(--radius-md\)/);
    expect(body).toMatch(/min-height: 44px/);
    expect(body).toMatch(/padding-inline: var\(--space-2\)/);
    expect(topRule('.composer-attach-error .msg-action:hover')).toMatch(/background: var\(--bg-hover-strong\)/);
    expect(fineRule('.composer-attach-error .msg-action')).toMatch(/min-height: 32px/);
  });
});

describe('작성기 칩 이미지 썸네일 CSS(D §6-5)', () => {
  it('정사각 2.5rem·cover·--radius-sm·1px --border-subtle·바탕 --bg-elevated, 줄지 않음', () => {
    const body = rule('.composer-chip-thumb');
    expect(body).toMatch(/width: 2\.5rem/);
    expect(body).toMatch(/height: 2\.5rem/);
    expect(body).toMatch(/object-fit: cover/);
    expect(body).toMatch(/border-radius: var\(--radius-sm\)/);
    expect(body).toMatch(/border: 1px solid var\(--border-subtle\)/);
    expect(body).toMatch(/background: var\(--bg-elevated\)/);
    expect(body).toMatch(/flex: none/);
    expect(body).not.toMatch(/px;?\s*(height|width)/);
  });
  it('border-box: 테두리를 포함해 바깥 크기가 정사각 2.5rem(칩 높이 50px 통일)', () => {
    expect(rule('.composer-chip-thumb')).toMatch(/box-sizing: border-box/);
  });
});
