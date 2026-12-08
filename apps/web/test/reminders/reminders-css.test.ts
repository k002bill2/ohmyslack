/** W-35 fix1 QA P3-1·P3-2·P3-3: 나중에 알림 화면·Dialog CSS(새 토큰 0, 기존 규칙 재사용). 참고 출처: 일반 관념. */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../src');
const reminders = readFileSync(join(SRC, 'features/reminders/reminders.css'), 'utf8');
const layout = readFileSync(join(SRC, 'features/layout/layout.css'), 'utf8');

/** 선택자 목록에 `selector`가 든 규칙 본문들. */
function blocks(css: string, selector: string): string[] {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => (m[1] ?? '').split(',').some((s) => s.trim() === selector)).map((m) => m[2] ?? '');
}

describe('CMP-41 나중에 알림 CSS', () => {
  it('[P3-1] 섹션 제목 h2는 항목 링크(.saved-link)와 같은 안쪽 여백 --space-4', () => {
    expect(blocks(reminders, '.reminder-section-title').join('')).toMatch(/padding-inline:\s*var\(--space-4\);/);
  });

  it('[P3-2] Dialog의 aria-disabled 버튼은 공통 비활성 버튼 규칙(.btn:disabled)과 같은 규칙을 쓴다', () => {
    const body = blocks(layout, ".reminder-dialog .btn[aria-disabled='true']");
    expect(body).toHaveLength(1);
    expect(blocks(layout, '.btn:disabled')).toEqual(body);
  });

  it('[P3-3] 터치·compact에서 라디오 선택지 행은 44px 이상, 라벨 히트 영역이 행 전체를 덮는다', () => {
    const media = reminders.indexOf('@media (pointer: coarse), (width <= 640px)');
    expect(media).toBeGreaterThan(-1);
    const scoped = reminders.slice(media);
    expect(blocks(scoped, '.reminder-choice').join('')).toMatch(/min-block-size:\s*44px;/);
    expect(blocks(reminders, '.reminder-choice').join('')).toMatch(/position:\s*relative;/);
    expect(blocks(reminders, '.reminder-choice label::after').join('')).toMatch(/position:\s*absolute;[\s\S]*inset:\s*0;/);
  });
});
