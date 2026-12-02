/** VOICE-AC-04 받아쓴 텍스트 삽입 규칙(U §2-17-4). 참고 출처: 일반 관념(텍스트 편집기 삽입). */
import { describe, expect, it } from 'vitest';
import { insertTranscript } from '../../src/features/voice';

describe('insertTranscript', () => {
  it('빈 초안: 받아쓴 텍스트만(trim)', () => {
    expect(insertTranscript('', 0, 0, '  안녕하세요  ')).toEqual({ text: '안녕하세요', caret: 5 });
  });

  it('끝: 앞 글자가 공백이 아니면 공백 1개', () => {
    expect(insertTranscript('회의는', 3, 3, '세 시입니다.')).toEqual({ text: '회의는 세 시입니다.', caret: 11 });
  });

  it('끝: 앞이 이미 공백이면 붙이지 않음', () => {
    expect(insertTranscript('회의는 ', 4, 4, '세 시')).toEqual({ text: '회의는 세 시', caret: 7 });
  });

  it('문장 중간: 앞뒤 공백을 붙이고 기존 초안 보존', () => {
    const r = insertTranscript('오늘회의', 2, 2, '오후');
    expect(r.text).toBe('오늘 오후 회의');
    expect(r.caret).toBe(5);
  });

  it('뒤 글자가 문장부호면 뒤 공백 없음', () => {
    expect(insertTranscript('좋아요.', 3, 3, '정말').text).toBe('좋아요 정말.');
  });

  it('선택 영역은 교체한다', () => {
    expect(insertTranscript('내일 갑니다', 0, 2, '모레')).toEqual({ text: '모레 갑니다', caret: 2 });
  });

  it('줄바꿈 앞: 뒤 공백 없음, 줄바꿈 보존', () => {
    expect(insertTranscript('첫 줄\n둘째 줄', 3, 3, '추가')).toEqual({ text: '첫 줄 추가\n둘째 줄', caret: 6 });
  });

  it('줄바꿈 뒤: 앞 공백 없음', () => {
    expect(insertTranscript('첫 줄\n', 4, 4, '둘째').text).toBe('첫 줄\n둘째');
  });

  it('받아쓴 텍스트가 비면(무음) 선택 영역도 지우지 않는다', () => {
    expect(insertTranscript('지우면 안 됨', 0, 3, '   ')).toEqual({ text: '지우면 안 됨', caret: 0 });
  });

  it('@이름은 그대로 텍스트로 넣는다(멘션 변환 없음)', () => {
    expect(insertTranscript('', 0, 0, '@홍길동 확인').text).toBe('@홍길동 확인');
  });
});
