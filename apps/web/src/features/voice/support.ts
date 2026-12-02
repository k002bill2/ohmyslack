import { useEffect, useState } from 'react';
import type { ActionResult, SttStatus, TranscribeOptions } from '../../data/index.js';
import type { VoiceEngine } from './engine.js';
import { browserMediaEnv, createRecorderEngine, type MediaEnv } from './recorder.js';

export interface SttApi {
  readonly sttStatus?: () => Promise<ActionResult<SttStatus>>;
  readonly transcribe?: (audio: Blob, options?: TranscribeOptions) => Promise<ActionResult<string>>;
}

/**
 * 지원 판정(U §2-17-1, 엔진 B): 마이크 녹음 가능 && `sttStatus().available`. 계정 준비(CSRF) 뒤 계정마다 1회 조회하고
 * 결과는 이 훅의 메모리 상태에만 둔다(저장소 금지, B7). 조회 실패 → 미지원(다음 앱 로드 때 다시 조회).
 */
export function useVoiceSupport(api: SttApi, accountId: string | undefined, media: () => MediaEnv | null = browserMediaEnv): VoiceEngine | null {
  const [engine, setEngine] = useState<VoiceEngine | null>(null);
  const { sttStatus, transcribe } = api;
  useEffect(() => {
    setEngine(null);
    const env = media();
    if (accountId === undefined || sttStatus === undefined || transcribe === undefined || env === null) return undefined;
    let live = true;
    void sttStatus().then(
      (r) => {
        if (!live || !r.ok || !r.value.available) return;
        setEngine(createRecorderEngine({ transcribe: (audio, options) => transcribe(audio, options), maxBytes: r.value.maxBytes, media: env }));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
    // 계정마다 1회 — 메서드 참조가 바뀌어도 다시 조회하지 않는다.
  }, [accountId]);
  return engine;
}
