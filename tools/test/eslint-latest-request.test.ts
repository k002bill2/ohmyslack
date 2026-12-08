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

const BYPASSES: readonly (readonly [string, string])[] = [
  ['as 단언', 'export const c = new (AbortController as typeof AbortController)();'],
  ['non-null 단언', 'export const c = new AbortController!();'],
  ['satisfies', 'export const c = new (AbortController satisfies typeof AbortController)();'],
  ['Reflect.construct', 'export const c = Reflect.construct(AbortController, []);'],
  ['구조분해 별칭', 'const { AbortController: AC } = globalThis;\nexport const c = new AC();'],
  ['구조분해 단축', 'const { AbortController } = globalThis;\nexport const c = AbortController;'],
  ['self.', 'export const c = new self.AbortController();'],
  ['globalThis.', 'export const c = new globalThis.AbortController();'],
  ['window.', 'export const c = new window.AbortController();'],
  ['globalThis[문자열]', "export const c = new globalThis['AbortController']();"],
  ['extends', 'export class Ctl extends AbortController {}'],
  ['별칭 변수', 'const AC = AbortController;\nexport const c = new AC();'],
];

describe('eslint: REVIEW 3.13 cannot be bypassed by referencing AbortController another way (QA P3-1)', () => {
  for (const [name, code] of BYPASSES) {
    it(`flags ${name}`, async () => {
      const found = await messages('apps/web/src/features/saved/new-loader.ts', code);
      expect(found.some((m) => MESSAGE.test(m)), found.join('\n')).toBe(true);
    });
  }

  it('flags .mts and .cts web sources too', async () => {
    for (const rel of ['apps/web/src/data/new-source.mts', 'apps/web/src/features/saved/new-loader.cts']) {
      expect((await messages(rel, 'export const c = new AbortController();\n')).some((m) => MESSAGE.test(m)), rel).toBe(true);
    }
  });

  it('ignores inline eslint-disable comments in web sources (QA P3-2)', async () => {
    for (const code of [
      '// eslint-disable-next-line no-restricted-syntax\nexport const c = new AbortController();\n',
      '/* eslint-disable */\nexport const c = new AbortController();\n',
      '/* eslint no-restricted-syntax: "off" */\nexport const c = new AbortController();\n',
    ]) {
      expect((await messages('apps/web/src/features/saved/new-loader.ts', code)).some((m) => MESSAGE.test(m)), code).toBe(true);
    }
  });

  it('reports a hand-made controller once, so ratchet counts stay stable', async () => {
    const found = await messages('apps/web/src/new-root.ts', 'export const c = new AbortController();\n');
    expect(found.filter((m) => MESSAGE.test(m))).toHaveLength(1);
  });

  it('allows AbortController and AbortSignal in type positions and AbortSignal factories', async () => {
    const code = [
      'const controllers = new Map<number, AbortController>();',
      'let s: AbortSignal = AbortSignal.timeout(1);',
      'export type Ctor = typeof AbortController;',
      'export function track(key: number, c: AbortController): AbortSignal {',
      '  controllers.set(key, c);',
      '  s = AbortSignal.any([s, c.signal]);',
      '  return s;',
      '}',
      '',
    ].join('\n');
    expect(await messages('apps/web/src/features/saved/new-loader.ts', code)).toEqual([]);
  });
});
