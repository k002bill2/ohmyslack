/**
 * FR-OPS-10 S1 보조: 웹 자체 RFC 4180 파서(TRD §6-1-2 (6), 새 의존성 0) — 따옴표·이스케이프 따옴표·CRLF/LF·빈 셀·필드 안 줄바꿈·BOM,
 * 표 상한(PREVIEW_CSV_MAX_ROWS 데이터 행 · PREVIEW_CSV_MAX_COLS 열)·숫자 열 판정.
 * 참고 출처: 일반 관념(RFC 4180).
 */
import { describe, expect, it, vi } from 'vitest';
import { PREVIEW_CSV_MAX_COLS, PREVIEW_CSV_MAX_ROWS } from '../../../../../packages/shared/src/index.js';
import { csvTable, parseCsv } from '../../../src/features/conversation/attachments/csv-parse.js';

describe('FR-OPS-10 parseCsv — RFC 4180', () => {
  it('쉼표·LF·CRLF로 칸과 행을 나누고 끝 줄바꿈은 빈 행을 만들지 않는다', () => {
    expect(parseCsv('a,b\r\nc,d\ne,f\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
      ['e', 'f'],
    ]);
  });

  it('따옴표 안의 쉼표·줄바꿈(CRLF 포함)은 칸 내용이고 두 따옴표는 따옴표 하나다', () => {
    expect(parseCsv('"x, y","line1\r\nline2","say ""hi"""\n')).toEqual([['x, y', 'line1\r\nline2', 'say "hi"']]);
  });

  it('빈 칸·빈 따옴표 칸을 보존한다', () => {
    expect(parseCsv('a,,c\n,"",\n')).toEqual([
      ['a', '', 'c'],
      ['', '', ''],
    ]);
  });

  it('선두 UTF-8 BOM(U+FEFF)을 지운다', () => {
    expect(parseCsv('\u{FEFF}name,age\n')).toEqual([['name', 'age']]);
  });

  it('닫히지 않은 따옴표는 끝까지 한 칸이다(예외 없음)', () => {
    expect(parseCsv('a,"unterminated\nrest')).toEqual([['a', 'unterminated\nrest']]);
  });

  it('수식처럼 보이는 칸도 문자 그대로다', () => {
    expect(parseCsv('=SUM(A1:A2),+1,-2,@x\n')).toEqual([['=SUM(A1:A2)', '+1', '-2', '@x']]);
  });
});

describe('FR-OPS-10 csvTable — 상한·숫자 열', () => {
  it('첫 행은 머리글이고 데이터 행은 상한까지만, 넘치면 truncatedRows', () => {
    const lines = ['h1,h2', ...Array.from({ length: PREVIEW_CSV_MAX_ROWS + 1 }, (_, i) => `r${i},${i}`)];
    const table = csvTable(lines.join('\n'), false);
    expect(table.header).toEqual(['h1', 'h2']);
    expect(table.body).toHaveLength(PREVIEW_CSV_MAX_ROWS);
    expect(table.truncatedRows).toBe(true);
    expect(table.truncatedCols).toBe(false);
  });

  it('데이터 행이 정확히 상한이면 잘리지 않는다', () => {
    const lines = ['h', ...Array.from({ length: PREVIEW_CSV_MAX_ROWS }, (_, i) => String(i))];
    const table = csvTable(lines.join('\n'), false);
    expect(table.body).toHaveLength(PREVIEW_CSV_MAX_ROWS);
    expect(table.truncatedRows).toBe(false);
  });

  it('열은 상한까지만, 넘치면 truncatedCols', () => {
    const row = Array.from({ length: PREVIEW_CSV_MAX_COLS + 3 }, (_, i) => `c${i}`).join(',');
    const table = csvTable(`${row}\n${row}\n`, false);
    expect(table.header).toHaveLength(PREVIEW_CSV_MAX_COLS);
    expect(table.body[0]).toHaveLength(PREVIEW_CSV_MAX_COLS);
    expect(table.truncatedCols).toBe(true);
  });

  it('FR-OPS-10 열 잘림은 표시 행(머리글 + 상한까지 데이터 행)으로만 판정한다 — 보이지 않는 행이 넓어도 truncatedCols 아님', () => {
    const wide = Array.from({ length: PREVIEW_CSV_MAX_COLS + 1 }, (_, i) => `w${i}`).join(',');
    const lines = ['h1,h2', ...Array.from({ length: PREVIEW_CSV_MAX_ROWS }, (_, i) => `r${i},${i}`), wide];
    const table = csvTable(lines.join('\n'), false);
    expect(table.truncatedRows).toBe(true);
    expect(table.truncatedCols).toBe(false);
    const visibleWide = csvTable(['h1,h2', wide, ...lines.slice(1)].join('\n'), false);
    expect(visibleWide.truncatedCols).toBe(true);
  });

  it('바이트가 잘린 입력은 끝 레코드(불완전할 수 있음)를 버린다', () => {
    expect(csvTable('h\n1\n2\n3', true).body).toEqual([['1'], ['2']]);
    expect(csvTable('h\n1\n2\n3', false).body).toEqual([['1'], ['2'], ['3']]);
  });

  it('숫자 열: 머리글을 뺀 비지 않은 칸이 모두 숫자 꼴이면 참', () => {
    const table = csvTable('이름,금액,비율,메모\nA,"1,200",12.5%,x\nB,-3,,1\nC,+0.5,7%,\n', false);
    expect(table.numeric).toEqual([false, true, true, false]);
  });

  // 32자 이하 최악 칸(정규식 실패 분기에서 역추적이 가장 긴 꼴) — 열마다 마지막 행에 하나씩 둔다(앞 칸이 숫자라 every가 끝까지 간다).
  const WORST = ['1'.repeat(31) + 'x', ','.repeat(30) + '1x', '1,'.repeat(15) + 'x', '-' + '1'.repeat(30) + '.'];
  const cols = PREVIEW_CSV_MAX_COLS;
  /** 데이터 rows행 × 상한 열: 32자 숫자 칸들 + 마지막 행 최악 칸, 0열 첫 칸은 길이 longLen의 숫자 + 문자(길이 상한 밖). */
  const worstCsv = (rows: number, longLen: number) => {
    const head = Array.from({ length: cols }, (_, c) => `h${c}`).join(',');
    const num = Array.from({ length: cols }, () => '1'.repeat(32));
    const long = [`${'1'.repeat(longLen)}x`, ...num.slice(1)].join(',');
    const last = Array.from({ length: cols }, (_, c) => `"${WORST[c % WORST.length]}"`).join(',');
    return [head, long, ...Array.from({ length: rows - 2 }, () => num.join(',')), last].join('\n');
  };

  it('FR-OPS-10 숫자 열 판정: 32자 이하 최악 칸은 정규식을 실제로 거치고, 32자 초과 칸은 정규식에 넣지 않는다', () => {
    const seen: number[] = [];
    const original = RegExp.prototype.test;
    const spy = vi.spyOn(RegExp.prototype, 'test').mockImplementation(function (this: RegExp, s: string) {
      seen.push(s.length);
      return original.call(this, s);
    });
    try {
      const table = csvTable(worstCsv(10, 2_000), false);
      expect(table.numeric).toEqual(Array.from({ length: cols }, () => false));
    } finally {
      spy.mockRestore();
    }
    expect(Math.max(...seen)).toBeLessThanOrEqual(32);
    // 0열은 첫 칸(길이 상한 밖)에서 끝나고, 나머지 열은 숫자 칸 9개 + 최악 칸 1개를 모두 판정한다.
    expect(seen).toHaveLength((cols - 1) * 10);
  });

  it('FR-OPS-10 숫자 열 판정 시간은 입력에 선형이다 — N과 4N 입력(최악 칸·긴 칸 포함)의 시간 비 ≤ 8(정규식 역추적 회귀)', () => {
    // 절대 시간 대신 비율: 선형이면 ≈4, 길이 상한이 없으면 긴 칸(40N자)이 제곱 비용이라 ≈16.
    const fastest = (text: string) =>
      Math.min(
        ...Array.from({ length: 5 }, () => {
          const started = performance.now();
          csvTable(text, false);
          return performance.now() - started;
        }),
      );
    const n = 120;
    const small = worstCsv(n, 40 * n);
    const large = worstCsv(4 * n, 160 * n);
    fastest(small);
    expect(fastest(large) / fastest(small)).toBeLessThanOrEqual(8);
  });

  it('FR-OPS-10 숫자 꼴 판정(UI_STATES §2-21-2 정본 꼴): 쉼표 위치는 보지 않고, 빈 칸·부호만·기호만·32자 초과 칸은 숫자가 아니다', () => {
    const numeric = (cell: string) => csvTable(`h\n"${cell}"\n`, false).numeric[0];
    for (const cell of ['0', '42', '-3', '+0.5', '1,200', '12,345,678.25', '12.5%', '-7%', '.5', '1,2', '12,34', ',5', '1,5', '1,,000', '1234,567']) {
      expect(numeric(cell), cell).toBe(true);
    }
    for (const cell of ['+', '-', '%', '.', '+%', '-.%', '3.', 'x1', '1e5', ',']) {
      expect(numeric(cell), cell).toBe(false);
    }
    expect(numeric('1'.repeat(32))).toBe(true);
    expect(numeric('1'.repeat(33))).toBe(false);
  });

  it('빈 입력은 머리글·행 0', () => {
    expect(csvTable('', false)).toMatchObject({ header: [], body: [], truncatedRows: false, truncatedCols: false });
  });
});
