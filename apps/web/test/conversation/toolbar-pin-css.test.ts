// @vitest-environment node
/**
 * UI_STATES §2-15-2 「본문을 가리지 않는 규칙」 1번 고정: 떠 있는 툴바·기본 배치 메시지 메뉴는 --msg-toolbar-shift만큼 내려온다.
 * 우클릭 좌표 배치([data-at='pointer'])는 그대로. jsdom은 cascade가 없어 소스 규칙만 고정한다.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const conversation = read('../../src/features/conversation/conversation.css');
const refresh = read('../../src/features/layout/refresh.css');
const ruleBody = (src: string, selector: string) =>
  [...src.matchAll(/([^{}@]+)\{([^{}]*)\}/g)]
    .filter((m) => (m[1] ?? '').split(',').map((s) => s.trim()).includes(selector))
    .map((m) => m[2] ?? '')
    .join('\n');

describe('툴바 고정 CSS', () => {
  it('떠 있는 툴바 top = 기존 위치 + --msg-toolbar-shift, 간격 운반자 scroll-margin-top = --space-1', () => {
    const body = ruleBody(conversation, '.msg-item .msg-toolbar');
    expect(body).toContain('top: calc(-1 * var(--space-4) + var(--msg-toolbar-shift, 0px))');
    expect(body).toContain('scroll-margin-top: var(--space-1)');
  });
  it('메시지 메뉴 기본 배치·위로 뒤집기도 같은 변수, 우클릭 좌표 규칙은 불변', () => {
    expect(ruleBody(refresh, '.msg-menu')).toContain('top: calc(var(--space-6) + var(--msg-toolbar-shift, 0px))');
    expect(ruleBody(refresh, ".msg-menu[data-flip='up']")).toContain('bottom: calc(100% - var(--space-2) - var(--msg-toolbar-shift, 0px))');
    const pointer = ruleBody(refresh, ".msg-menu[data-at='pointer']");
    expect(pointer).toContain('top: var(--msg-menu-y)');
    expect(pointer).not.toContain('--msg-toolbar-shift');
    expect(ruleBody(refresh, ".msg-menu[data-flip='up'][data-at='pointer']")).toContain('bottom: calc(100% - var(--msg-menu-y))');
  });
});
