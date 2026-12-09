import { readdirSync, readFileSync } from 'node:fs';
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

const BYPASS_RULES = ['no-restricted-imports', 'no-restricted-syntax', 'no-eval', 'no-implied-eval', 'no-new-func'];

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

  it('REVIEW 3.9: child_process는 stt/runner.ts·attachments/preview-worker.ts 밖 서버 소스에서 정적·동적 import 모두 실패한다', async () => {
    const statics = ["import { spawn } from 'node:child_process';\nexport { spawn };\n", "import { execFile } from 'child_process';\nexport { execFile };\n"];
    for (const file of ['apps/server/src/modules/attachments/service.ts', 'apps/server/src/modules/stt/routes.ts', 'apps/server/src/app.ts', 'apps/server/src/main.ts']) {
      for (const code of statics) expect(await ruleIds(file, code), file).toContain('no-restricted-imports');
      expect(await ruleIds(file, "export const f = () => import('node:child_process');\n"), file).toContain('no-restricted-syntax');
      expect(await ruleIds(file, "export const f = () => import('child_process');\n"), file).toContain('no-restricted-syntax');
    }
    for (const own of subfolders('apps/server/src/modules')) {
      expect(await ruleIds(`apps/server/src/modules/${own}/x.ts`, statics[0] ?? ''), own).toContain('no-restricted-imports');
    }
  });

  it('REVIEW 3.9(SEC-04): 템플릿 리터럴·계산된 지정자 import()·createRequire·node:module·cluster 우회도 실패한다', async () => {
    const bypasses: Array<[string, string]> = [
      ['template', "export const f = () => import(`node:child_process`);\n"],
      ['computed', "const name = ['node:child', 'process'].join('_');\nexport const f = () => import(name);\n"],
      ['createRequire', "import { createRequire } from 'node:module';\nexport const cp = createRequire(import.meta.url)('child_process');\n"],
      ['module-bare', "import * as m from 'module';\nexport const cp = m.createRequire(import.meta.url)('child_process');\n"],
      ['cluster', "import cluster from 'node:cluster';\nexport const f = () => cluster.fork();\n"],
      ['cluster-bare', "import cluster from 'cluster';\nexport const f = () => cluster.fork();\n"],
      ['dynamic-module', "export const f = () => import('node:module');\n"],
      ['getBuiltinModule', "export const cp = process.getBuiltinModule('node:child_process');\n"],
      // sec2-02·review2 P3-1: 계산 멤버·구조 분해·process.binding·eval/new Function
      ['getBuiltinModule-computed', "export const cp = process['getBuiltinModule']('node:child_process');\n"],
      ['getBuiltinModule-destructure', "const { getBuiltinModule: g } = process;\nexport const cp = g('node:child_process');\n"],
      ['process-binding', "export const sp = process.binding('spawn_sync');\n"],
      ['eval', "export const f = () => eval(\"import('node:child_process')\");\n"],
      ['new-Function', "export const f = new Function(\"return import('node:child_process')\");\n"],
      ['implied-eval', "setTimeout(\"import('node:child_process')\", 0);\n"],
    ];
    const missed: string[] = [];
    for (const file of ['apps/server/src/modules/attachments/service.ts', 'apps/server/src/app.ts']) {
      for (const [label, code] of bypasses) {
        if (!(await ruleIds(file, code)).some((id) => BYPASS_RULES.includes(id))) missed.push(`${file} ${label}`);
      }
    }
    expect(missed).toEqual([]);
    // 서버 밖(웹·도구)과 허용 두 파일의 리터럴 import()는 그대로다.
    expect(await ruleIds('apps/server/src/modules/attachments/service.ts', "export const f = () => import('./repo.js');\n")).toEqual([]);
  });

  it('REVIEW 3.9: 허용 두 파일은 child_process를 쓰되 B1(다른 모듈 repo 금지)은 그대로 걸린다', async () => {
    for (const file of ['apps/server/src/modules/stt/runner.ts', 'apps/server/src/modules/attachments/preview-worker.ts']) {
      expect(await ruleIds(file, "import { spawn } from 'node:child_process';\nexport { spawn };\n"), file).toEqual([]);
      expect(await ruleIds(file, "import { x } from '../conversations/repo.js';\nexport { x };\n"), file).toContain('no-restricted-imports');
      expect(await ruleIds(file, "export const f = () => import('../conversations/repo.js');\n"), file).toContain('no-restricted-syntax');
    }
    // B1은 래칫과 합친 뒤에도 모든 서버 파일에서 그대로다.
    expect(await ruleIds('apps/server/src/modules/attachments/service.ts', "import { x } from '../conversations/repo.js';\nexport { x };\n")).toContain('no-restricted-imports');
    expect(await ruleIds('apps/server/src/app.ts', "import { x } from './modules/auth/repo.js';\nexport { x };\n")).toContain('no-restricted-imports');
  });

  it('REVIEW 3.9: 실제 호출 코드(stt/runner.ts 본문)를 다른 서버 파일 위치에 두면 실패한다', async () => {
    const runner = readFileSync(join(REPO, 'apps/server/src/modules/stt/runner.ts'), 'utf8');
    expect(await ruleIds('apps/server/src/modules/stt/runner.ts', runner)).toEqual([]);
    expect(await ruleIds('apps/server/src/modules/stt/routes-copy.ts', runner)).toContain('no-restricted-imports');
    const worker = readFileSync(join(REPO, 'apps/server/src/modules/attachments/preview-worker.ts'), 'utf8');
    expect(await ruleIds('apps/server/src/modules/attachments/preview-service.ts', worker)).toContain('no-restricted-imports');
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
