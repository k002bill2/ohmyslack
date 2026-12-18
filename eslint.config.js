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
const B1_OUTSIDE_REGEX = '(?:^|/)modules/[^/]+/repo[^/]*$';
const B8_OUTSIDE_REGEX = `(?:^|/)features/[^/]+${FEATURE_INTERNAL}`;
const B1_MODULE_MESSAGE = 'B1: 다른 모듈의 repo 대신 그 모듈의 service를 호출합니다.';
const B1_OUTSIDE_MESSAGE = 'B1: 모듈 밖에서는 repo를 직접 import하지 않습니다.';
const B8_FEATURE_MESSAGE =
  'B8: 다른 기능 폴더는 index.ts 공개 API(폴더 경로)로만 import합니다 — 필요한 이름을 그 기능의 index.ts에서 export하고 `../<기능>`에서 import하세요.';
const B8_OUTSIDE_MESSAGE =
  'B8: 기능 폴더는 index.ts 공개 API(폴더 경로)로만 import합니다 — 필요한 이름을 그 기능의 index.ts에서 export하고 `./features/<기능>`에서 import하세요.';
/** REVIEW 3.7 셀렉터. `no-restricted-syntax`는 블록 사이에서 덮어써지므로 이 규칙을 다시 정하는 블록은 이 목록을 함께 넣는다. */
const API_RESPONSE_SELECTORS = [
  { selector: `${API_CALL} > TSTypeParameterInstantiation > :not(TSUnknownKeyword, TSUndefinedKeyword)`, message: API_RESPONSE_MESSAGE },
  ...['', 'AwaitExpression > ', 'TSSatisfiesExpression > ', 'TSSatisfiesExpression > AwaitExpression > '].map((between) => ({
    selector: `${ASSERTION} > ${between}${API_CALL}`,
    message: API_RESPONSE_MESSAGE,
  })),
];

/** REVIEW 3.13 헬퍼: 키별 「현재 요청」만 응답을 반영한다. 컨트롤러는 여기서만 만든다(반복: 4b56584 — 손 비교 가드 누락). */
/** 웹 소스 전체. `.mts`·`.cts`도 같은 규칙을 받는다(QA P3-1). */
const WEB_SRC = 'apps/web/src/**/*.{ts,tsx,mts,cts}';
const LATEST_REQUEST_FILE = 'apps/web/src/data/latest-request.ts';
/**
 * 값 위치의 `AbortController` 참조 자체를 막는다 — `new`만 보면 단언·별칭·구조분해·`globalThis.`·`extends`·`Reflect.construct`로 우회된다(QA P3-1).
 * 타입 위치(`Map<K, AbortController>`, `typeof AbortController` 타입)는 허용한다. 식별자 하나에 한 번만 걸려 래칫 개수가 바뀌지 않는다.
 */
const TYPE_POSITION = ':matches(TSTypeReference, TSTypeQuery, TSQualifiedName, TSClassImplements, TSInterfaceHeritage) *';
const LATEST_REQUEST_SELECTOR = {
  selector: `:matches(Identifier[name='AbortController']:not(${TYPE_POSITION}), MemberExpression[computed=true] > Literal.property[value='AbortController'])`,
  message:
    'REVIEW 3.13: AbortController를 직접 만들지 않습니다 — 응답 반영 전 최신 요청인지 확인하도록 apps/web/src/data의 createLatestRequests()로 start(key)하고 상태 갱신은 request.settle(() => …) 안에서 하세요. 시간 제한만 필요하면 AbortSignal.timeout(ms)을 쓰세요.',
};

/**
 * 정적 import 경로 정규식을 동적 `import('…')`에도 적용한다(no-restricted-imports는 정적 import만 본다, QA P3-2).
 * esquery 정규식 리터럴은 `/`를 담을 수 없어 `\x2F`로 바꾼다.
 * @param {string} regex @param {string} message
 */
function dynamicImport(regex, message) {
  return { selector: `ImportExpression > Literal.source[value=/${regex.replaceAll('/', '\\x2F')}/]`, message };
}

/** B7: 지속 저장소 전역. 예외 파일은 자기 전역 하나만 허용한다. */
const PERSIST_GLOBALS = ['localStorage', 'sessionStorage', 'indexedDB', 'caches'];
const PERSIST_EXCEPTIONS = {
  'apps/web/src/features/pwa/sw.ts': 'caches',
  'apps/web/src/features/sync/checkpoint.ts': 'localStorage',
  'apps/web/src/features/layout/split-prefs.ts': 'localStorage',
  'apps/web/src/features/layout/push-open-store.ts': 'sessionStorage',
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

/**
 * REVIEW 3.9·DEV_DESIGN 6-8-1(SEC F-07): 서버 프로세스에서 자식 프로세스를 띄우는 곳은 두 파일뿐이다 — STT 실행기와 미리보기 격리 워커.
 * 그 밖의 서버 소스는 `child_process`를 정적·동적 import할 수 없다(새 호출 위치는 규칙 실패). 이 규칙은 같은 `no-restricted-imports`를 쓰는
 * B1 블록에 합쳐 둔다(flat config는 뒤 블록의 같은 규칙 옵션이 앞 블록을 덮어쓴다).
 */
const CHILD_PROCESS_ALLOWED = ['apps/server/src/modules/stt/runner.ts', 'apps/server/src/modules/attachments/preview-worker.ts'];
const CHILD_PROCESS_MESSAGE =
  'REVIEW 3.9: 서버에서 자식 프로세스는 modules/stt/runner.ts·modules/attachments/preview-worker.ts에서만 띄웁니다 — 외부 도구는 그 두 경계(인자 배열·env allowlist·마감)를 거치세요.';
/**
 * 우회 경로도 막는다(SEC-04): `module`(createRequire로 CJS require), `cluster`(fork = 자식 프로세스), 리터럴이 아닌 import()(템플릿·계산된 지정자),
 * `getBuiltinModule`(이름·문자열 어디서든 — 계산 멤버 `process['getBuiltinModule']`·구조 분해 포함), `process.binding`, 그리고 서버 src 전체의
 * `no-eval`·`no-implied-eval`·`no-new-func`(SERVER_EVAL_RULES, sec2-02·review2 P3-1). 서버 소스에 쓰임 0(도입 시점 grep)이라 기존분 래칫 없이 바로 금지한다.
 * 래칫 범위 밖·수용(실수 드리프트 백스톱이지 런타임 경계가 아님, THREAT_MODEL TM-ATT-20): 별칭(`const p = process; p.binding(…)`),
 * `Reflect.get(process, …)`, 템플릿·연결로 만든 속성 이름 같은 그 밖의 우회는 선택자로 쫓지 않는다 — 리뷰(REVIEW 3.9)가 잡는다.
 */
const CHILD_PROCESS_PATHS = ['node:child_process', 'child_process', 'node:module', 'module', 'node:cluster', 'cluster'].map((name) => ({ name, message: CHILD_PROCESS_MESSAGE }));
const CHILD_PROCESS_DYNAMIC = [
  { selector: 'ImportExpression > Literal.source[value=/^(?:node:)?(?:child_process|module|cluster)$/]', message: CHILD_PROCESS_MESSAGE },
  { selector: "ImportExpression[source.type!='Literal']", message: `${CHILD_PROCESS_MESSAGE} (import()는 문자열 리터럴 지정자만 — 템플릿·계산된 지정자 금지)` },
  { selector: "Identifier[name='createRequire']", message: CHILD_PROCESS_MESSAGE },
  { selector: "Identifier[name='getBuiltinModule']", message: CHILD_PROCESS_MESSAGE },
  { selector: "Literal[value='getBuiltinModule']", message: CHILD_PROCESS_MESSAGE },
  { selector: "MemberExpression[object.name='process'][property.name='binding']", message: CHILD_PROCESS_MESSAGE },
];
/** 문자열 코드 실행은 서버 src 어디서도 금지(허용 두 파일 포함 — 그 두 파일도 쓰지 않는다). */
const SERVER_EVAL_RULES = { 'no-eval': 'error', 'no-implied-eval': 'error', 'no-new-func': 'error' };

/** @param {string} regex @param {string} message @param {boolean} banChild */
function serverRules(regex, message, banChild) {
  return {
    'no-restricted-imports': ['error', { ...(banChild ? { paths: CHILD_PROCESS_PATHS } : {}), patterns: [{ regex, message }] }],
    'no-restricted-syntax': ['error', dynamicImport(regex, message), ...(banChild ? CHILD_PROCESS_DYNAMIC : [])],
  };
}

/** @param {string} own */
function serverModuleBlocks(own) {
  const regex = `(?:^|/)(?!${own}/)(?!\\.\\.?/)[^/.][^/]*/repo[^/]*$`;
  const allowed = CHILD_PROCESS_ALLOWED.filter((file) => file.startsWith(`apps/server/src/modules/${own}/`));
  return [
    { files: [`apps/server/src/modules/${own}/**/*.ts`], ignores: allowed, rules: serverRules(regex, B1_MODULE_MESSAGE, true) },
    ...(allowed.length === 0 ? [] : [{ files: allowed, rules: serverRules(regex, B1_MODULE_MESSAGE, false) }]),
  ];
}

/** @param {string} own */
function webFeatureBlock(own) {
  const others = WEB_FEATURES.filter((f) => f !== own).join('|');
  const regex = `(?:^|/)(?:${others})${FEATURE_INTERNAL}`;
  return {
    files: [`apps/web/src/features/${own}/**/*.{ts,tsx,mts,cts}`],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ regex, message: B8_FEATURE_MESSAGE }] }],
      'no-restricted-syntax': ['error', ...API_RESPONSE_SELECTORS, LATEST_REQUEST_SELECTOR, dynamicImport(regex, B8_FEATURE_MESSAGE)],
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
    rules: serverRules(B1_OUTSIDE_REGEX, B1_OUTSIDE_MESSAGE, true),
  },
  ...SERVER_MODULES.flatMap(serverModuleBlocks),
  // no-implied-eval은 전역 setTimeout·setInterval 참조만 본다 — 서버 src에 두 전역을 선언해 규칙이 볼 수 있게 한다.
  { files: ['apps/server/src/**/*.ts'], languageOptions: { globals: { setTimeout: 'readonly', setInterval: 'readonly' } }, rules: SERVER_EVAL_RULES },
  {
    files: [WEB_SRC],
    /** 웹 소스는 인라인 `eslint-disable`로 경계·3.7·3.13 규칙을 끌 수 없다(QA P3-2). 예외는 래칫(eslint-suppressions.json)으로만. */
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' },
    rules: { 'no-restricted-syntax': ['error', ...API_RESPONSE_SELECTORS, LATEST_REQUEST_SELECTOR] },
  },
  {
    files: [WEB_SRC],
    ignores: ['apps/web/src/features/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ regex: B8_OUTSIDE_REGEX, message: B8_OUTSIDE_MESSAGE }] }],
      'no-restricted-syntax': ['error', ...API_RESPONSE_SELECTORS, LATEST_REQUEST_SELECTOR, dynamicImport(B8_OUTSIDE_REGEX, B8_OUTSIDE_MESSAGE)],
    },
  },
  ...WEB_FEATURES.map(webFeatureBlock),
  {
    files: [LATEST_REQUEST_FILE],
    rules: { 'no-restricted-syntax': ['error', ...API_RESPONSE_SELECTORS, dynamicImport(B8_OUTSIDE_REGEX, B8_OUTSIDE_MESSAGE)] },
  },
  {
    files: [WEB_SRC],
    ignores: Object.keys(PERSIST_EXCEPTIONS),
    rules: persistRules(PERSIST_GLOBALS),
  },
  ...Object.entries(PERSIST_EXCEPTIONS).map(([file, allowed]) => ({
    files: [file],
    rules: persistRules(PERSIST_GLOBALS.filter((name) => name !== allowed)),
  })),
);
