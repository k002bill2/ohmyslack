import { createContext, useContext } from 'react';
import type { VoiceEngine } from './engine.js';

/** 지원 판정을 통과한 엔진(없으면 null = 미지원, 버튼 숨김). AppShell이 한 번 정해 내려준다. */
export const VoiceEngineContext = createContext<VoiceEngine | null>(null);

export const useVoiceEngine = (): VoiceEngine | null => useContext(VoiceEngineContext);
