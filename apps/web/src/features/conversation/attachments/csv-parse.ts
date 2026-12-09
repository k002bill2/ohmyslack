import { PREVIEW_CSV_MAX_COLS, PREVIEW_CSV_MAX_ROWS } from '../../../../../../packages/shared/src/index.js';

/**
 * 웹 자체 CSV 파서(RFC 4180, TRD §6-1-2 (6) — 새 의존성 0). 구분자는 쉼표, 레코드 끝은 CRLF·LF·CR.
 * 따옴표 칸 안의 쉼표·줄바꿈은 내용이고 `""`는 따옴표 하나. 닫히지 않은 따옴표는 입력 끝까지 한 칸(예외 없음). 선두 BOM 제거.
 * 칸 값은 문자열 그대로다(수식·숫자 해석 없음). 참고 출처: 일반 관념(RFC 4180).
 */
export function parseCsv(input: string): string[][] {
  const text = input.startsWith('\u{FEFF}') ? input.slice(1) : input;
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  const endField = () => {
    record.push(field);
    field = '';
  };
  const endRecord = () => {
    endField();
    records.push(record);
    record = [];
  };
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 2;
        continue;
      }
      if (ch === '"') quoted = false;
      else field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') endField();
    else if (ch === '\r' || ch === '\n') {
      endRecord();
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
    } else field += ch;
    i += 1;
  }
  if (quoted || field !== '' || record.length > 0) endRecord();
  return records;
}

/** 표 미리보기 모양: 머리글(첫 레코드) + 데이터 행(상한까지), 열 상한, 숫자 열 여부(열마다). */
export interface CsvTable {
  readonly header: readonly string[];
  readonly body: readonly (readonly string[])[];
  readonly numeric: readonly boolean[];
  readonly truncatedRows: boolean;
  readonly truncatedCols: boolean;
}

/**
 * 숫자 꼴(UI_STATES §2-21-2): 부호·천 단위 쉼표(세 자리 묶음)·소수점·퍼센트. 값은 재포맷하지 않는다.
 * 수량자끼리 같은 문자를 나눠 갖지 않는 꼴이라 실패해도 역추적이 입력 길이에 선형이다(정수부·소수부 모두 생략 가능하므로 숫자 1자는 따로 요구).
 * 참고 출처: 일반 관념(정규식 역추적).
 */
const NUMERIC = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?%?$/;
const HAS_DIGIT = /\d/;
/** 숫자 꼴로 볼 칸 길이 상한(★32자 — 천 단위 쉼표를 넣은 int64 범위 정수 + 소수·부호·퍼센트에 충분). 넘으면 정규식 없이 숫자 아님. */
const NUMERIC_CELL_MAX_LENGTH = 32;

function isNumericCell(cell: string): boolean {
  return cell.length <= NUMERIC_CELL_MAX_LENGTH && HAS_DIGIT.test(cell) && NUMERIC.test(cell);
}

function numericColumns(body: readonly (readonly string[])[], width: number): boolean[] {
  return Array.from({ length: width }, (_, col) => {
    const cells = body.map((row) => row[col] ?? '').filter((cell) => cell !== '');
    return cells.length > 0 && cells.every(isNumericCell);
  });
}

/**
 * CSV 텍스트 → 표. `bytesTruncated`(앞 PREVIEW_TEXT_MAX_BYTES만 받음)면 끝 레코드는 잘렸을 수 있어 버린다.
 * 데이터 행 상한 PREVIEW_CSV_MAX_ROWS는 머리글을 빼고 센다(★ — 「501행 입력 → 500행」을 머리글 + 데이터 501행으로 읽음).
 */
export function csvTable(text: string, bytesTruncated: boolean): CsvTable {
  const all = parseCsv(text);
  const records = bytesTruncated ? all.slice(0, -1) : all;
  const [head = [], ...rest] = records;
  const truncatedRows = rest.length > PREVIEW_CSV_MAX_ROWS;
  // 열 잘림은 보이는 행(머리글 + 상한까지 데이터 행)만 본다 — 숨은 행이 넓다고 「50열만 표시」를 내지 않는다.
  const truncatedCols = [head, ...rest.slice(0, PREVIEW_CSV_MAX_ROWS)].some((r) => r.length > PREVIEW_CSV_MAX_COLS);
  const header = head.slice(0, PREVIEW_CSV_MAX_COLS);
  const body = rest.slice(0, PREVIEW_CSV_MAX_ROWS).map((r) => r.slice(0, PREVIEW_CSV_MAX_COLS));
  const width = Math.max(header.length, ...body.map((r) => r.length), 0);
  return { header, body, numeric: numericColumns(body, width), truncatedRows, truncatedCols };
}
