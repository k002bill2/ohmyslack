/**
 * 검색어의 비교 형태(TRD R3.40): NFC와 NFD, 같으면 하나. 저장 body는 정규화하지 않으므로(macOS 붙여넣기 등 NFD 본문)
 * SQL 일치·관련도·matches 모두 두 형태 중 하나라도 맞으면 일치로 본다. 대소문자 접기 규칙은 각 형태에 그대로 적용된다.
 */
export function searchTermForms(term: string): readonly string[] {
  const composed = term.normalize('NFC');
  const decomposed = term.normalize('NFD');
  return composed === decomposed ? [composed] : [composed, decomposed];
}
