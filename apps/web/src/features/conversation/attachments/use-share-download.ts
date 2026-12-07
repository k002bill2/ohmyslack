import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { canShareDocumentFile, fetchDocumentFile, shareDocumentFile, type ShareNavigator } from './share-download.js';

/** 공유 경로 상태(UI_STATES §2-13): 준비(idle) · 받는 중 · 다시 눌러 열기(ready) · 실패. */
export type ShareDownloadState = 'idle' | 'fetching' | 'ready' | 'failed';

const isPlainClick = (e: MouseEvent<HTMLAnchorElement>) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/**
 * 홈 화면 앱 「받기」 공유 경로. `handle`이 true면 클릭을 맡은 것(기본 동작 취소), false면 기존 링크 경로로 넘긴다.
 * 받는 중·시트 표시 중 중복 탭은 무시. 탭 활성화가 만료되면(NotAllowedError) File을 메모리에 두고 다음 탭에 fetch 없이 바로 연다.
 * 언마운트 때 진행 중 요청을 끊고 File 참조를 놓는다.
 */
export function useShareDownload(href: string, filename: string, mime: string, onGone: () => void) {
  const [state, setState] = useState<ShareDownloadState>('idle');
  const busy = useRef(false);
  const pending = useRef<File | null>(null);
  const inflight = useRef<AbortController | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      inflight.current?.abort();
      inflight.current = null;
      pending.current = null;
    };
  }, []);

  const nav: ShareNavigator = navigator;

  const runShare = async (file: File) => {
    busy.current = true;
    const outcome = await shareDocumentFile(nav, file);
    if (!mounted.current) return;
    busy.current = false;
    pending.current = outcome === 'retry' ? file : null;
    setState(outcome === 'retry' ? 'ready' : outcome === 'failed' ? 'failed' : 'idle');
  };

  const fetchAndShare = async () => {
    busy.current = true;
    setState('fetching');
    const controller = new AbortController();
    inflight.current = controller;
    const result = await fetchDocumentFile(href, filename, mime, controller.signal).catch(() => null);
    if (result === null || controller.signal.aborted) return;
    inflight.current = null;
    if (result.kind === 'file') {
      await runShare(result.file);
      return;
    }
    busy.current = false;
    setState(result.kind === 'gone' ? 'idle' : 'failed');
    if (result.kind === 'gone') onGone();
  };

  const handle = (e: MouseEvent<HTMLAnchorElement>): boolean => {
    if (!isPlainClick(e)) return false;
    if (busy.current) {
      e.preventDefault();
      return true;
    }
    const file = pending.current;
    if (file !== null) {
      e.preventDefault();
      void runShare(file);
      return true;
    }
    if (!canShareDocumentFile(nav, filename, mime)) return false;
    e.preventDefault();
    void fetchAndShare();
    return true;
  };

  return { state, handle };
}
