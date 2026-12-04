/** CMP-30 Jarvis 「알림 설정」 Dialog 폭(UI_STATES §2-10): wide·medium 확정 폭, compact(≤640) auto. 다른 CSS가 덮어쓰지 않는지 확인한다. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../src');

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return cssFiles(path);
    return name.endsWith('.css') ? [path] : [];
  });
}

/** css 조각에서 `selector` 규칙들의 `property` 마지막 선언 값. */
function lastDecl(css: string, selector: string, property: string): string | undefined {
  const re = new RegExp(`(^|\\n)\\s*${selector.replace('.', '\\.')} \\{([^}]*)\\}`, 'g');
  let value: string | undefined;
  for (const m of css.matchAll(re)) {
    for (const d of (m[2] ?? '').matchAll(new RegExp(`${property}:\\s*([^;]+);`, 'g'))) value = d[1]?.trim();
  }
  return value;
}

describe('CMP-30 알림 설정 Dialog 폭', () => {
  const css = readFileSync(join(SRC, 'features/pwa/pwa.css'), 'utf8');
  const media = css.indexOf('@media (width <= 640px)');
  const top = media === -1 ? css : css.slice(0, media);
  const compact = media === -1 ? '' : css.slice(media);

  it('wide·medium: 본문 폭 min(30rem, 100vw − 4×--space-6) — 퍼센트 없음(상태별 문장 길이와 무관)', () => {
    expect(lastDecl(top, '.push-dialog-body', 'inline-size')).toBe('min(30rem, calc(100vw - 4 * var(--space-6)))');
  });

  it('compact(≤640)는 auto(화면 폭 Dialog 규칙 그대로)', () => {
    expect(lastDecl(compact, '.push-dialog-body', 'inline-size')).toBe('auto');
  });

  it('다른 CSS 파일은 .push-dialog-body를 선언하지 않는다', () => {
    const others = cssFiles(SRC).filter((f) => !f.endsWith('pwa.css'));
    for (const f of others) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\.push-dialog-body\b/);
  });
});
