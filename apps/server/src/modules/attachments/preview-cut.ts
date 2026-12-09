/**
 * 미리보기 본문 자르기(TRD §6-1-2). S1에서는 사용처가 없고 S2 `/render`(격리 컨테이너 정화 산출물 inline, ADR-005 §7)가 다시 쓴다.
 * 앞 `max` 바이트로 자르되 UTF-8 문자를 쪼개지 않는다: 경계 뒤가 연속 바이트면 그 문자의 리드까지 물러난다.
 */
export function cutUtf8(bytes: Buffer, max: number): Buffer {
  if (bytes.length <= max) return bytes;
  let end = max;
  while (end > max - 3 && end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end);
}
