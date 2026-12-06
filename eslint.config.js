// @ts-check
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

/** @param {string} rel 저장소 루트 기준 디렉터리 — 그 아래 폴더 이름 목록 */
function subfolders(rel) {
  return readdirSync(join(import.meta.dirname, rel), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

/** 서버 도메인 모듈 = `apps/server/src/modules/*` 폴더(DEV_DESIGN §2-1). B1: 다른 모듈의 repo는 직접 import하지 않는다. */
const SERVER_MODULES = subfolders('apps/server/src/modules');
/** 웹 기능 폴더 = `apps/web/src/features/*` 폴더(DEV_DESIGN §2-1). B8: 다른 기능은 index.ts 공개 API로만 참조한다. */
const WEB_FEATURES = subfolders('apps/web/src/features');
/** 기능 폴더 경로 뒤의 내부 경로. `index`(공개 API) 자체는 허용한다. */
const FEATURE_INTERNAL = '/(?!index(?:\\.[jt]sx?)?$).+';
/** REVIEW 3.7(B5 계약 단일 정의): 서버 응답을 api 호출 타입 인자·`as`로 단언하지 않는다 — shared zod 스키마로 검증한다(반복: b243ca4, 7afcb40). */
const API_CALL = "CallExpression[callee.type='MemberExpression'][callee.object.name='api'][callee.property.name=/^(get|post|put|patch|del|upload)$/]";
/** 응답을 단언하는 문법: `as`·`<T>x`. 사이에 `await`·`satisfies`가 끼어도 같은 단언이다(QA P3-1 c·d). */
const ASSERTION = ':matches(TSAsExpression, TSTypeAssertion)';
const API_RESPONSE_MESSAGE =
  'REVIEW 3.7: 서버 응답을 타입 인자·as로 단언하지 않습니다 — api.get<unknown>(…)로 받고 @ohmyslack/shared 응답 스키마로 safeParse하세요(예: apps/web/src/data/http-source.ts의 parseWriteResponse·historyResponseSchema).';
/** B7: 지속 저장소 전역. 예외 파일은 자기 전역 하나만 허용한다. */
const PERSIST_GLOBALS = ['localStorage', 'sessionStorage', 'indexedDB', 'caches'];
const PERSIST_EXCEPTIONS = {
  'apps/web/src/features/pwa/sw.ts': 'caches',
  'apps/web/src/features/sync/checkpoint.ts': 'localStorage',
  'apps/web/src/features/layout/split-prefs.ts': 'localStorage',
};

/** @param {readonly string[]} names */
function persistRules(names) {
  const message = 'B7: 대화 본문·인증 응답을 브라우저 지속 저장소에 넣지 않습니다(DEV_DESIGN §2-2).';
  return {
    'no-restricted-globals': ['error', ...names.map((name) => ({ name, message }))],
    'no-restricted-properties': [
      'error',
      ...['window', 'self', 'globalThis'].flatMap((object) =>
        names.map((property) => ({ object, property, message })),
      ),
    ],
  };
}

/** @param {string} own */
function serverModuleBlock(own) {
  return {
    files: [`apps/server/src/modules/${own}/**/*.ts`],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: `(?:^|/)(?!${own}/)(?!\\.\\.?/)[^/.][^/]*/repo[^/]*$`,
              message: 'B1: 다른 모듈의 repo 대신 그 모듈의 service를 호출합니다.',
            },
          ],
        },
      ],
    },
  };
}

/** @param {string} own */
function webFeatureBlock(own) {
  const others = WEB_FEATURES.filter((f) => f !== own).join('|');
  return {
    files: [`apps/web/src/features/${own}/**/*.{ts,tsx}`],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: `(?:^|/)(?:${others})${FEATURE_INTERNAL}`,
              message:
                'B8: 다른 기능 폴더는 index.ts 공개 API(폴더 경로)로만 import합니다 — 필요한 이름을 그 기능의 index.ts에서 export하고 `../<기능>`에서 import하세요.',
            },
          ],
        },
      ],
    },
  };
}

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'reports/**', 'coverage/**', 'dev/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['apps/server/src/**/*.ts'],
    ignores: ['apps/server/src/modules/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(?:^|/)modules/[^/]+/repo[^/]*$',
              message: 'B1: 모듈 밖에서는 repo를 직접 import하지 않습니다.',
            },
          ],
        },
      ],
    },
  },
  ...SERVER_MODULES.map(serverModuleBlock),
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: ['apps/web/src/features/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: `(?:^|/)features/[^/]+${FEATURE_INTERNAL}`,
              message:
                'B8: 기능 폴더는 index.ts 공개 API(폴더 경로)로만 import합니다 — 필요한 이름을 그 기능의 index.ts에서 export하고 `./features/<기능>`에서 import하세요.',
            },
          ],
        },
      ],
    },
  },
  ...WEB_FEATURES.map(webFeatureBlock),
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: `${API_CALL} > TSTypeParameterInstantiation > :not(TSUnknownKeyword, TSUndefinedKeyword)`,
          message: API_RESPONSE_MESSAGE,
        },
        ...['', 'AwaitExpression > ', 'TSSatisfiesExpression > ', 'TSSatisfiesExpression > AwaitExpression > '].map((between) => ({
          selector: `${ASSERTION} > ${between}${API_CALL}`,
          message: API_RESPONSE_MESSAGE,
        })),
      ],
    },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: Object.keys(PERSIST_EXCEPTIONS),
    rules: persistRules(PERSIST_GLOBALS),
  },
  ...Object.entries(PERSIST_EXCEPTIONS).map(([file, allowed]) => ({
    files: [file],
    rules: persistRules(PERSIST_GLOBALS.filter((name) => name !== allowed)),
  })),
);
