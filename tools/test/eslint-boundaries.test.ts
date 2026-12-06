import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const eslint = new ESLint({ cwd: REPO });

function subfolders(rel: string): string[] {
  return readdirSync(join(REPO, rel), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

async function ruleIds(rel: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(REPO, rel) });
  return (result?.messages ?? []).map((m) => m.ruleId ?? 'parse-error');
}

describe('eslint boundary rules (DEV_DESIGN §2-2)', () => {
  it('B1: module code may not import another module repo, only its own', async () => {
    const file = 'apps/server/src/modules/messages/service.ts';
    expect(await ruleIds(file, "import { x } from '../conversations/repo.js';\nexport { x };\n"))
      .toContain('no-restricted-imports');
    expect(await ruleIds(file, "import { x } from './repo.js';\nexport { x };\n")).toEqual([]);
    expect(await ruleIds(file, "import { x } from '../conversations/service.js';\nexport { x };\n")).toEqual([]);
    expect(await ruleIds('apps/server/src/app.ts', "import { x } from './modules/auth/repo.js';\nexport { x };\n"))
      .toContain('no-restricted-imports');
  });

  it('B1: dynamic import() of another module repo is flagged too (QA P3-2)', async () => {
    const file = 'apps/server/src/modules/messages/service.ts';
    expect(await ruleIds(file, "export const f = () => import('../conversations/repo.js');\n")).toContain('no-restricted-syntax');
    expect(await ruleIds(file, "export const f = () => import('./repo.js');\n")).toEqual([]);
    expect(await ruleIds(file, "export const f = () => import('../conversations/service.js');\n")).toEqual([]);
    expect(await ruleIds('apps/server/src/app.ts', "export const f = () => import('./modules/auth/repo.js');\n"))
      .toContain('no-restricted-syntax');
    expect(await ruleIds('apps/server/src/app.ts', "export const f = () => import('./modules/auth/index.js');\n")).toEqual([]);
  });

  it('B1: every folder under apps/server/src/modules is covered (list comes from the folders)', async () => {
    const modules = subfolders('apps/server/src/modules');
    expect(modules.length).toBeGreaterThan(1);
    for (const own of modules) {
      const other = modules.find((m) => m !== own);
      const file = `apps/server/src/modules/${own}/service.ts`;
      expect(await ruleIds(file, `import { x } from '../${other}/repo.js';\nexport { x };\n`), own)
        .toContain('no-restricted-imports');
    }
  });

  it('B7: persistent storage globals are banned in web src except the two files', async () => {
    const regular = 'apps/web/src/features/conversation/store.ts';
    for (const code of [
      "export const v = localStorage.getItem('k');\n",
      "export const v = window.sessionStorage.length;\n",
      "export const v = indexedDB;\n",
      "export const v = self.caches;\n",
    ]) {
      expect((await ruleIds(regular, code)).some((id) => id.startsWith('no-restricted'))).toBe(true);
    }
    expect(await ruleIds('apps/web/src/features/sync/checkpoint.ts', "export const v = localStorage.getItem('c');\n"))
      .toEqual([]);
    expect(await ruleIds('apps/web/src/features/sync/checkpoint.ts', 'export const v = indexedDB;\n'))
      .toContain('no-restricted-globals');
    expect(await ruleIds('apps/web/src/features/pwa/sw.ts', "export const v = caches.open('shell');\n")).toEqual([]);
    expect(await ruleIds('apps/web/src/features/pwa/sw.ts', "export const v = localStorage;\n"))
      .toContain('no-restricted-globals');
  });

  it('B8: features import each other only through the folder index', async () => {
    const file = 'apps/web/src/features/thread/Panel.tsx';
    expect(await ruleIds(file, "import { a } from '../sync/checkpoint';\nexport { a };\n"))
      .toContain('no-restricted-imports');
    expect(await ruleIds(file, "import { a } from '../sync';\nexport { a };\n")).toEqual([]);
    expect(await ruleIds('apps/web/src/App.tsx', "import { a } from './features/auth/form';\nexport { a };\n"))
      .toContain('no-restricted-imports');
    expect(await ruleIds('apps/web/src/App.tsx', "import { a } from './features/auth';\nexport { a };\n")).toEqual([]);
  });

  it('B8: dynamic import() of another feature internal file is flagged too (QA P3-2)', async () => {
    const file = 'apps/web/src/features/layout/AppShell.tsx';
    const b8 = async (rel: string, code: string) =>
      (await eslint.lintText(code, { filePath: join(REPO, rel) }))[0]?.messages.map((m) => `${m.ruleId}: ${m.message}`) ?? [];
    // 재현: correct-pilot QA 1-b8-probe-reexport-dynamic
    const flagged = await b8(file, "export const lazy = () => import('../sidebar/icons.js');\n");
    expect(flagged).toHaveLength(1);
    expect(flagged[0]).toMatch(/^no-restricted-syntax: B8: .*index\.ts/);
    for (const ok of ["import('../sidebar')", "import('../sidebar/index.js')", "import('./local.js')", "import('react')"]) {
      expect(await ruleIds(file, `export const lazy = () => ${ok};\n`), ok).toEqual([]);
    }
    expect(await ruleIds('apps/web/src/App.tsx', "export const lazy = () => import('./features/auth/form.js');\n"))
      .toContain('no-restricted-syntax');
    expect(await ruleIds('apps/web/src/App.tsx', "export const lazy = () => import('./features/auth');\n")).toEqual([]);
  });

  it('B8: feature folders keep the REVIEW 3.7 response checks (same rule, merged options)', async () => {
    const code = "type Api = Record<string, <T>(p: string) => Promise<T>>;\ndeclare const api: Api; type Me = unknown;\nexport const f = async () => (await api.get('/api/me')) as Me;\n";
    expect(await ruleIds('apps/web/src/features/layout/AppShell.tsx', code)).toContain('no-restricted-syntax');
    expect(await ruleIds('apps/web/src/features/loose.ts', code)).toContain('no-restricted-syntax');
    expect(await ruleIds('apps/web/src/App.tsx', code)).toContain('no-restricted-syntax');
  });

  it('B8: the folder index file itself is the public API', async () => {
    const file = 'apps/web/src/features/conversation/Composer.tsx';
    expect(await ruleIds(file, "import { a } from '../voice/index.js';\nexport { a };\n")).toEqual([]);
    expect(await ruleIds(file, "import { a } from '../voice/index';\nexport { a };\n")).toEqual([]);
    expect(await ruleIds(file, "import { a } from '../voice/index-helpers.js';\nexport { a };\n"))
      .toContain('no-restricted-imports');
    expect(await ruleIds('apps/web/src/App.tsx', "import { a } from './features/voice/index.js';\nexport { a };\n"))
      .toEqual([]);
  });

  it('B8: every folder under apps/web/src/features is covered (list comes from the folders)', async () => {
    const features = subfolders('apps/web/src/features');
    expect(features.length).toBeGreaterThan(1);
    for (const own of features) {
      const other = features.find((f) => f !== own);
      const file = `apps/web/src/features/${own}/X.tsx`;
      expect(await ruleIds(file, `import { a } from '../${other}/internal.js';\nexport { a };\n`), own)
        .toContain('no-restricted-imports');
      expect(await ruleIds(file, `import { a } from '../${other}';\nexport { a };\n`), own).toEqual([]);
      expect(await ruleIds(file, `export const lazy = () => import('../${other}/internal.js');\n`), own)
        .toContain('no-restricted-syntax');
    }
    // 3663656: layout(옛 손 목록 밖) → conversation 내부 파일
    expect(
      await ruleIds(
        'apps/web/src/features/layout/AppShell.tsx',
        "import type { A } from '../conversation/attachments/composer-upload.js';\nexport type { A };\n",
      ),
    ).toContain('no-restricted-imports');
  });
});
