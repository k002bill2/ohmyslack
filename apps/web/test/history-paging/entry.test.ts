// @vitest-environment node
/** CMP-06 이전 페이지 트리거 단일 진입점(QA4 D-3): AppShell의 이전 페이지 요청은 requestOlder 안에서만 나간다. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = readFileSync(fileURLToPath(new URL('../../src/features/layout/AppShell.tsx', import.meta.url)), 'utf8');
const CALL = 'loadOlderRef.current?.(';

/** `const requestOlder = ` 선언부터 같은 들여쓰기의 닫는 `};`까지. */
function requestOlderBody(): string {
  const start = src.indexOf('  const requestOlder = ');
  if (start < 0) throw new Error('requestOlder 없음');
  const end = src.indexOf('\n  };\n', start);
  return src.slice(start, end);
}

describe('이전 페이지 요청 진입점', () => {
  it('loadOlderRef 호출은 모두 requestOlder 안에 있다(「다시 시도」 즉시 경로 포함)', () => {
    const total = src.split(CALL).length - 1;
    const inside = requestOlderBody().split(CALL).length - 1;
    expect(total).toBeGreaterThan(0);
    expect(inside).toBe(total);
  });

  it('스크롤·재평가·「다시 시도」는 requestOlder(source)로만 부른다', () => {
    expect(src).toContain("requestOlder('scroll')");
    expect(src).toContain("requestOlder('auto')");
    expect(src).toContain("requestOlder('retry')");
    // 데이터 소스 loadOlder는 prop 배선 1곳에서만 직접 부른다.
    expect(src.split('dataSource.loadOlder?.(').length - 1).toBe(1);
  });
});
