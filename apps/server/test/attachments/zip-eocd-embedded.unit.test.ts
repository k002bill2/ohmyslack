import { describe, expect, it } from 'vitest';
import type { SniffBudget } from '../../src/modules/attachments/doc-budget.js';
import { classify } from '../../src/modules/attachments/doc-sniff.js';
import { buildZip, pptxEntries, xlsxEntries } from './fixtures/zip-builder.js';

/**
 * 내장 Office 개체(무압축 저장 xlsx = ZIP)가 든 정상 OOXML(정본: TRD §6-1-1 (1) 「ZIP 컨테이너 규칙」).
 * 내부 ZIP의 EOCD 서명이 바깥 파일 끝 스캔 창 안에 평문으로 남는다.
 */
const budget: SniffBudget = { now: () => 0, deadline: 1000 };
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

describe('엔트리 데이터 안 EOCD 서명', () => {
  it('무압축 내장 xlsx(내부 EOCD 포함)가 든 pptx는 pptx로 판정된다', () => {
    const inner = buildZip(xlsxEntries());
    const zip = buildZip(pptxEntries([{ name: 'ppt/embeddings/x.xlsx', data: inner, method: 0 }]));
    expect(classify(zip, 'pptx', budget)).toMatchObject({ kind: 'file', mime: PPTX, hasMacros: false });
  });
});
