import { describe, expect, it } from 'vitest';
import { G1_STEPS, runGateG1, summaryTable } from '../gate-g1.ts';
import { VERIFY_ARTIFACTS, type VerifyStep } from '../verify.ts';
import { captureCtx } from './helpers.ts';

describe('gate:g1', () => {
  it('순서가 verify → perf:latency → check:fr-coverage --mode=gate로 고정이다(verify가 perf 결과를 지우므로)', () => {
    expect(G1_STEPS.map((s) => s.args.join(' '))).toEqual(['verify', 'perf:latency', 'check:fr-coverage --mode=gate']);
    expect(VERIFY_ARTIFACTS).toContain('reports/vitest-perf.json');
  });

  it('전부 통과하면 3단계를 순서대로 실행하고 PASS 요약을 출력한다', async () => {
    const ran: VerifyStep[] = [];
    const ctx = captureCtx('/repo', {});
    const code = await runGateG1(ctx, (step, cwd) => {
      expect(cwd).toBe('/repo');
      ran.push(step);
      return 0;
    });
    expect(code).toBe(0);
    expect(ran).toEqual(G1_STEPS);
    const out = ctx.lines.join('\n');
    expect(out).toContain('| 1 | pnpm verify | PASS | 0 |');
    expect(out).toContain('| 3 | pnpm check:fr-coverage --mode=gate | PASS | 0 |');
    expect(out).toContain('G1 PASSED');
  });

  it('첫 실패에서 멈추고 실패 단계·종료 코드와 미실행 단계를 요약한다', async () => {
    const ran: string[] = [];
    const ctx = captureCtx('/repo', {});
    const code = await runGateG1(ctx, (step) => {
      ran.push(step.label);
      return step.label === 'perf:latency' ? 3 : 0;
    });
    expect(code).toBe(1);
    expect(ran).toEqual(['verify', 'perf:latency']);
    const out = ctx.lines.join('\n');
    expect(out).toContain('<<< [G1 2/3] pnpm perf:latency EXIT=3');
    expect(out).toContain('| 2 | pnpm perf:latency | FAIL | 3 |');
    expect(out).toContain('| 3 | pnpm check:fr-coverage --mode=gate | 미실행 | - |');
    expect(out).toContain('G1 FAILED at perf:latency (EXIT=3)');
    expect(out).not.toContain('G1 PASSED');
  });

  it('verify가 실패하면 perf·gate를 실행하지 않는다', async () => {
    const ran: string[] = [];
    const code = await runGateG1(captureCtx('/repo', {}), (step) => {
      ran.push(step.label);
      return 1;
    });
    expect(code).toBe(1);
    expect(ran).toEqual(['verify']);
  });

  it('summaryTable 형식', () => {
    expect(summaryTable([{ step: { label: 'x', args: ['x'] }, code: null }])).toEqual([
      '| # | 단계 | 결과 | 종료 코드 |', '|---|---|---|---|', '| 1 | pnpm x | 미실행 | - |',
    ]);
  });
});
