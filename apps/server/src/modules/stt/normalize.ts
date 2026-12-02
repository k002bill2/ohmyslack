/**
 * whisper stdout 정규화(정본: TRD §6-3). 줄마다 앞뒤 공백을 지우고 빈 줄을 버린 뒤 공백 하나로 잇는다.
 * 비발화 토큰(`[BLANK_AUDIO]`·`[음악]`처럼 대괄호, `(음악)`처럼 소괄호, `*박수*`처럼 별표로 감싼 조각, ♪·♫)을
 * 지웠을 때 남는 글자가 없으면 빈 문자열을 돌려준다. 발화가 섞여 있으면 원문(이은 텍스트)을 그대로 돌려준다.
 */
const NON_SPEECH = /\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|[♪♫]/gu;

export function normalizeTranscript(stdout: string): string {
  const text = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join(' ');
  return text.replace(NON_SPEECH, '').trim() === '' ? '' : text;
}
