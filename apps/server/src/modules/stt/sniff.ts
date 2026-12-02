/**
 * 오디오 형식 판정(정본: TRD §6-3). Content-Type 본질 타입과 매직 바이트를 따로 판정하고, 둘의 계열이 맞을 때만 받는다.
 * 판정 결과로 ffmpeg 입력 demuxer를 서버가 정한다(ffmpeg 자동 탐지를 쓰지 않는다).
 */
export type SttDemuxer = 'matroska' | 'mov' | 'ogg' | 'wav' | 'mp3' | 'aac';

const ALL_DEMUXERS: readonly SttDemuxer[] = Object.freeze(['matroska', 'mov', 'ogg', 'wav', 'mp3', 'aac']);

/**
 * 허용 Content-Type 본질 타입 → 받을 수 있는 demuxer. `video/webm`·`video/mp4`는 일부 브라우저의 오디오 전용 녹음 표기.
 * `application/octet-stream`은 웹이 녹음 Blob의 type이 빈 문자열일 때 보내는 값 — 계열 검사 없이 매직 바이트 판정만으로 demuxer를 정한다.
 */
export const STT_CONTENT_TYPES: ReadonlyMap<string, readonly SttDemuxer[]> = new Map<string, readonly SttDemuxer[]>([
  ['audio/webm', ['matroska']],
  ['video/webm', ['matroska']],
  ['audio/mp4', ['mov']],
  ['video/mp4', ['mov']],
  ['audio/ogg', ['ogg']],
  ['audio/wav', ['wav']],
  ['audio/x-wav', ['wav']],
  ['audio/aac', ['aac']],
  ['audio/mpeg', ['mp3']],
  ['application/octet-stream', ALL_DEMUXERS],
]);

/** `audio/webm;codecs=opus` → `audio/webm`. 없거나 빈 값은 undefined. */
export function essenceType(contentType: string | undefined): string | undefined {
  if (contentType === undefined) return undefined;
  const essence = (contentType.split(';')[0] ?? '').trim().toLowerCase();
  return essence === '' ? undefined : essence;
}

function ascii(bytes: Uint8Array, offset: number, text: string): boolean {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i += 1) if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  return true;
}

/** 매직 바이트 → demuxer. 모르는 형식은 undefined. */
export function sniffAudio(bytes: Uint8Array): SttDemuxer | undefined {
  const b0 = bytes[0];
  const b1 = bytes[1];
  if (bytes.length >= 4 && b0 === 0x1a && b1 === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'matroska';
  if (ascii(bytes, 4, 'ftyp')) return 'mov';
  if (ascii(bytes, 0, 'OggS')) return 'ogg';
  if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WAVE')) return 'wav';
  if (ascii(bytes, 0, 'ID3')) return 'mp3';
  if (b0 !== 0xff || b1 === undefined) return undefined;
  // ADTS: 동기 12비트 + layer 00. MPEG 오디오 프레임: 동기 11비트 + version ≠ 01(예약) + layer ≠ 00.
  if ((b1 & 0xf6) === 0xf0) return 'aac';
  if ((b1 & 0xe0) === 0xe0 && ((b1 >> 3) & 0x03) !== 0x01 && ((b1 >> 1) & 0x03) !== 0x00) return 'mp3';
  return undefined;
}

export type MediaVerdict =
  | { readonly ok: true; readonly demuxer: SttDemuxer }
  | { readonly ok: false; readonly status: 400 | 415; readonly code: 'invalid_request' | 'stt_unsupported_media' };

/** 빈 본문 400 → 허용 밖 Content-Type 415 → 매직 판정 실패·계열 불일치 415. */
export function judgeMedia(contentType: string | undefined, body: Uint8Array): MediaVerdict {
  if (body.length === 0) return { ok: false, status: 400, code: 'invalid_request' };
  const essence = essenceType(contentType);
  const allowed = essence === undefined ? undefined : STT_CONTENT_TYPES.get(essence);
  const demuxer = sniffAudio(body);
  if (allowed === undefined || demuxer === undefined || !allowed.includes(demuxer)) {
    return { ok: false, status: 415, code: 'stt_unsupported_media' };
  }
  return { ok: true, demuxer };
}
