import { describe, expect, it } from 'vitest';
import type { SniffBudget } from '../../src/modules/attachments/doc-budget.js';
import { checkExtension, classify, type DocMatch } from '../../src/modules/attachments/doc-sniff.js';
import { buildZip, pptxEntries, xlsxEntries } from './fixtures/zip-builder.js';

/**
 * OOXML 안 내장 개체의 매크로 → has_macros(정본: TRD §6-1-1 (3) 「내장 개체」, THREAT_MODEL TM-ATT-07).
 * 내장 매크로는 hasMacros만 켜고 macroOoxml은 false — MIME·확장자는 바깥 형식 그대로(.pptx 415 아님).
 */
const budget: SniffBudget = { now: () => 0, deadline: 1000 };
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
type FileMatch = Extract<DocMatch, { kind: 'file' }>;

const classifyFile = (b: Buffer, ext: string): FileMatch => {
  const m = classify(b, ext, budget);
  if (m.kind !== 'file') throw new Error('expected file match');
  return m;
};

describe('내장 개체 매크로 표지', () => {
  it('무압축 내장 xlsm(안에 xl/vbaProject.bin)이 든 pptx → has_macros=true, MIME pptx, .pptx 통과', () => {
    const inner = buildZip(xlsxEntries([{ name: 'xl/vbaProject.bin', data: Buffer.from('vba') }]));
    const outer = buildZip(pptxEntries([{ name: 'ppt/embeddings/a.xlsm', data: inner, method: 0 }]));
    const match = classifyFile(outer, 'pptx');
    expect(match).toMatchObject({ mime: PPTX, hasMacros: true, macroOoxml: false });
    expect(checkExtension(match, 'pptx')).toEqual({ ok: true, ext: 'pptx' });
  });
});
