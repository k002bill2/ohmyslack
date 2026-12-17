// @vitest-environment node
/**
 * CMP-38 상태 줄 위치(U §2-17-2 「입력란 바로 아래·도구 줄 위」, §2-17-7 편집기 「입력란 바로 아래(버튼 줄 위)」).
 * DOM 순서는 입력란 → 상태 줄 → 도구라 flex `order`로 줄을 끝으로 밀면 시각 순서가 어긋난다(QA D2).
 * jsdom은 레이아웃이 없어 소스 규칙만 고정한다(composer-focus-css.test.ts와 같은 방식). 참고 출처: 일반 관념.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../../src/features/voice/voice.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = (selector: string) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => (m[1] ?? '').trim() === selector).map((m) => m[2] ?? '');

describe('FR-CLIENT-07 음성 상태 줄 시각 순서', () => {
  it('기본 상태 줄 규칙은 order를 바꾸지 않는다 — DOM 순서대로 입력란 아래·도구 줄 위(작성기·편집기)', () => {
    const base = rules('.composer-voice-line');
    expect(base.length).toBeGreaterThan(0);
    for (const body of base) expect(body).not.toMatch(/(^|;|\s)order\s*:\s*(?!0\s*;)/u);
  });

  it('compact 본문 작성기도 2줄 배치(입력 위 줄 · 도구 아래 줄)라 order 규칙이 없다 — DOM 순서대로 입력란 아래·도구 줄 위', () => {
    const compact = rules(".app-shell[data-layout='compact'] [data-composer='main'] > .composer .composer-voice-line");
    for (const body of compact) expect(body).not.toMatch(/(^|;|\s)order\s*:\s*(?!0\s*;)/u);
  });
});
