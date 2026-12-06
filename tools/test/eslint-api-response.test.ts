import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const eslint = new ESLint({ cwd: REPO });
const FILE = 'apps/web/src/data/http-source.ts';
const API = 'type Api = Record<string, <T>(path: string, body?: unknown) => Promise<T>>;\n';

async function ruleIds(rel: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(REPO, rel) });
  return (result?.messages ?? []).map((m) => m.ruleId ?? 'parse-error');
}

describe('eslint: web reads server responses through shared zod schemas (B5, REVIEW 3.7)', () => {
  it('flags a response type asserted through the api call type argument', async () => {
    // b243ca4 이전 형태 / 7afcb40 이전 형태
    for (const code of [
      "export const f = async () => (await api.post<MessageWriteResponse>('/api/x', {})).message;\n",
      "export const f = async () => (await api.get<{ messages: Message[] }>('/api/x')).messages;\n",
      "export const f = async () => api.patch<MessageWriteResponse>('/api/x', {});\n",
      "export const f = async () => api.del<MessageDeleteResponse>('/api/x');\n",
    ]) {
      expect(await ruleIds(FILE, `${API}declare const api: Api; type MessageWriteResponse = unknown; type MessageDeleteResponse = unknown; type Message = unknown;\n${code}`), code)
        .toContain('no-restricted-syntax');
    }
  });

  it('flags a response cast with `as` right after the api call', async () => {
    const code = API + "declare const api: Api; type Me = unknown;\nexport const f = async () => (await api.get('/api/me')) as Me;\n";
    expect(await ruleIds(FILE, code)).toContain('no-restricted-syntax');
  });

  it('flags angle-bracket assertions and as-casts that go through satisfies (QA P3-1 c·d)', async () => {
    for (const code of [
      "export const f = async () => <Me>(await api.get('/api/me'));\n",
      "export const f = () => <Promise<Me>>api.get('/api/me');\n",
      "export const f = async () => (await api.get('/api/me')) satisfies unknown as Me;\n",
      "export const f = () => api.get('/api/me') satisfies unknown as Promise<Me>;\n",
    ]) {
      expect(await ruleIds(FILE, `${API}declare const api: Api; type Me = unknown;\n${code}`), code).toContain('no-restricted-syntax');
    }
  });

  it('allows unknown/undefined type arguments and schema parsing', async () => {
    const code = API + [
      'declare const api: Api; declare const historyResponseSchema: { safeParse(v: unknown): unknown };',
      "export const a = async () => historyResponseSchema.safeParse(await api.get<unknown>('/api/x'));",
      "export const b = async () => api.del<undefined>('/api/x');",
      "export const c = async () => api.post('/api/x', {});",
      '',
    ].join('\n');
    expect(await ruleIds(FILE, code)).toEqual([]);
  });

  it('existing violations are only a per-file count baseline for that one rule (ratchet)', () => {
    const baseline = JSON.parse(readFileSync(join(REPO, 'apps/web/eslint-suppressions.json'), 'utf8')) as Record<
      string,
      Record<string, { count: number }>
    >;
    for (const [path, rules] of Object.entries(baseline)) {
      expect(path.startsWith('src/'), path).toBe(true);
      expect(Object.keys(rules), path).toEqual(['no-restricted-syntax']);
    }
  });
});
