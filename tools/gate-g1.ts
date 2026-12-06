import type { RunContext } from './lib/cli.ts';
import { spawnExec, type Exec, type VerifyStep } from './verify.ts';

/**
 * G1 판정 일괄 실행. 순서 고정: verify → perf:latency → check:fr-coverage --mode=gate.
 * verify는 시작 때 VERIFY_ARTIFACTS(reports/vitest-perf.json 포함)를 지우므로 perf를 먼저 돌리면
 * gate가 FR-SYNC-01 「지정 테스트 실행 결과 없음」으로 실패한다. 순서를 사람 기억에 맡기지 않는다.
 * .env.test 로드는 호출자 몫(`set -a; . ./.env.test; set +a`), 테스트 DB 확인은 perf:latency가 한다.
 */
export const G1_STEPS: readonly VerifyStep[] = [
  { label: 'verify', args: ['verify'] },
  { label: 'perf:latency', args: ['perf:latency'] },
  { label: 'check:fr-coverage --mode=gate', args: ['check:fr-coverage', '--mode=gate'] },
];

export type StepResult = { readonly step: VerifyStep; readonly code: number | null };

/** 3단계 요약 표. code null = 앞 단계 실패로 실행하지 않음. */
export function summaryTable(results: readonly StepResult[]): string[] {
  const rows = results.map(({ step, code }, i) => {
    const status = code === null ? '미실행' : code === 0 ? 'PASS' : 'FAIL';
    return `| ${i + 1} | pnpm ${step.args.join(' ')} | ${status} | ${code ?? '-'} |`;
  });
  return ['| # | 단계 | 결과 | 종료 코드 |', '|---|---|---|---|', ...rows];
}

export async function runGateG1(ctx: RunContext, exec: Exec, steps: readonly VerifyStep[] = G1_STEPS): Promise<number> {
  const results: StepResult[] = steps.map((step) => ({ step, code: null }));
  let failed: StepResult | undefined;
  for (const [index, step] of steps.entries()) {
    const head = `[G1 ${index + 1}/${steps.length}] pnpm ${step.args.join(' ')}`;
    ctx.out(`\n>>> ${head}`);
    const code = exec(step, ctx.cwd);
    ctx.out(`<<< ${head} EXIT=${code}`);
    results[index] = { step, code };
    if (code !== 0) {
      failed = { step, code };
      break;
    }
  }
  ctx.out('');
  summaryTable(results).forEach((line) => ctx.out(line));
  if (failed !== undefined) {
    ctx.err(`G1 FAILED at ${failed.step.label} (EXIT=${failed.code})`);
    return 1;
  }
  ctx.out('G1 PASSED');
  return 0;
}

export async function run(_argv: readonly string[], ctx: RunContext): Promise<number> {
  return runGateG1(ctx, spawnExec);
}
