// @vitest-environment node
/**
 * 사이드바 폴더 순환 순서(D7)·CSS 계약(FOLDER-AC-20–24). 21–24는 실렌더 측정이 정본(ego-browser QA 이관) — jsdom은 계산 스타일을
 * 못 보므로 여기서는 소스 규칙 구조만 고정한다. 참고 출처: 일반 관념.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Space, SidebarFolderView } from '../../src/data';
import { cycleOrder } from '../../src/features/sidebar';
import { adjacentSpace } from '../../src/features/layout/shell-state.js';

const css = readFileSync(fileURLToPath(new URL('../../src/features/layout/refresh.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const sp = (id: string, extra: Partial<Space> = {}): Space => ({ id, kind: 'channel', name: id, unreadCount: 0, mentionCount: 0, unreadThreadCount: 0, ...extra });
const fv = (id: string, position: number, ids: string[], collapsed = false): SidebarFolderView => ({ id, name: id, position, collapsed, conversationIds: ids });

describe('사이드바 폴더 순서·스타일', () => {
  it('FOLDER-AC-20 Ctrl+Alt+↓ 순서 = 표시 순서(접힌 폴더 안 건너뜀), Shift(안 읽음만)는 접힌 폴더 안 안 읽은 채널에 도착', () => {
    const spaces = [sp('out'), sp('in-open'), sp('hidden', { unreadCount: 2 }), { ...sp('dm'), kind: 'dm' as const }];
    const folders = [fv('closed', 0, ['hidden'], true), fv('open', 1, ['in-open'])];
    const order = cycleOrder(spaces, folders, null);
    expect(order.visible).toEqual(['in-open', 'out', 'dm']);
    expect(order.all).toEqual(['hidden', 'in-open', 'out', 'dm']);
    expect(adjacentSpace(order.visible, 'in-open', 1)).toBe('out');
    const unread = (id: string) => spaces.find((s) => s.id === id)!.unreadCount > 0;
    expect(adjacentSpace(order.all, 'out', 1, unread)).toBe('hidden');
    // 도착하면 「접힘 + 현재 대화」 예외로 그 행이 보인다 — 선택 후 visible 순서에 포함.
    expect(cycleOrder(spaces, folders, 'hidden').visible).toContain('hidden');
  });

  it('FOLDER-AC-21 (구조) 머리 「⋯」는 정밀 포인터에서 visibility 자리 확보, 행 「⋯」는 절대 위치 겹침, 머리 글자 = 섹션 제목 층', () => {
    expect(css).toMatch(/\.space-folder-menu\s*\{\s*visibility:\s*hidden;/);
    expect(css).toMatch(/\.space-row-menu\s*\{[^}]*position:\s*absolute;/);
    expect(css).toMatch(/\.space-folder-title \.space-folder-toggle\s*\{[^}]*font-size:\s*var\(--text-xs\);[^}]*font-weight:\s*600;/);
    expect(css).toMatch(/\.space-folder-title \.space-folder-toggle\s*\{[^}]*min-width:\s*0;/);
  });

  it('FOLDER-AC-22 (구조) compact 머리 3rem·--text-xs, 「⋯」·진입점 최소 44×44(정밀 포인터만 24)', () => {
    expect(css).toMatch(/\.app-shell\[data-layout='compact'\] \.space-folder-title \.space-folder-toggle\s*\{[^}]*min-height:\s*3rem;[^}]*font-size:\s*var\(--text-xs\);/);
    expect(css).toMatch(/\.space-folder-menu,\s*\.space-folder-create\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/);
  });

  it('FOLDER-AC-23 (구조) 폴더 규칙은 기존 토큰 var(--…)만 쓰고 색 리터럴 0', () => {
    const block = css.slice(css.indexOf('.space-folder-title'));
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(/);
  });

  it('FOLDER-AC-24 (구조) 화살표 회전 transition은 prefers-reduced-motion에서 none', () => {
    expect(css).toMatch(/\.space-folder-chevron\s*\{[^}]*transition:\s*transform var\(--motion-fast\);/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.space-folder-chevron\s*\{\s*transition:\s*none;/);
  });
});
