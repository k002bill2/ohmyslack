import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const eslint = new ESLint({ cwd: REPO });
const MESSAGE = /REVIEW 3\.13: AbortController를 직접 만들지 않습니다/;

async function messages(rel: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(REPO, rel) });
  return (result?.messages ?? []).map((m) => m.message);
}

describe('eslint: web async responses go through createLatestRequests (REVIEW 3.13)', () => {
  it('flags a hand-made AbortController in feature folders and outside them (e4750a2 형태)', async () => {
    const code = [
      'declare const upload: (o: { signal: AbortSignal }) => Promise<unknown>;',
      'declare const patch: (v: unknown) => void;',
      'const controllers = new Map<number, AbortController>();',
      'export function begin(key: number) {',
      '  const controller = new AbortController();',
      '  controllers.set(key, controller);',
      '  void upload({ signal: controller.signal }).then((r) => patch(r));',
      '}',
      '',
    ].join('\n');
    for (const rel of [
      'apps/web/src/features/conversation/attachments/new-drafts.ts',
      'apps/web/src/features/saved/new-loader.tsx',
      'apps/web/src/data/new-source.ts',
      'apps/web/src/new-root.ts',
    ]) {
      expect((await messages(rel, code)).some((m) => MESSAGE.test(m)), rel).toBe(true);
    }
  });

  it('allows the helper itself and code that settles through it', async () => {
    expect(await messages('apps/web/src/data/latest-request.ts', 'export const c = new AbortController();\n')).toEqual([]);
    const code = [
      "import { createLatestRequests } from '../../data/index.js';",
      'declare const upload: (o: { signal: AbortSignal }) => Promise<unknown>;',
      'declare const patch: (v: unknown) => void;',
      'const requests = createLatestRequests<number>();',
      'export function begin(key: number) {',
      '  const request = requests.start(key);',
      '  void upload({ signal: request.signal }).then((r) => request.settle(() => patch(r)));',
      '}',
      'export const timed = () => AbortSignal.timeout(1000);',
      '',
    ].join('\n');
    expect(await messages('apps/web/src/features/saved/new-loader.ts', code)).toEqual([]);
  });
});
