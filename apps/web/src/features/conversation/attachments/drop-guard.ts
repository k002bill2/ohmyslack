import { useEffect } from 'react';
import { hasDraggedFiles } from './drop-files.js';

type Target = Pick<Window, 'addEventListener' | 'removeEventListener'>;

/**
 * 작성기 밖에 파일을 떨어뜨려도 브라우저가 그 파일로 이동하지 않게(특히 .html이 PWA를 덮어쓰지 않게)
 * Files 드래그의 dragover/drop 기본 동작만 막는다. 첨부하지 않는다. 해제 함수를 돌려준다.
 * 작성기 핸들러(React 루트)가 먼저 처리한 dragover는 그 dropEffect를 존중하고, 처리되지 않은 곳만 'none'으로 둔다.
 */
export function installFileDropGuard(target: Target): () => void {
  const onDragOver = (e: DragEvent) => {
    if (!hasDraggedFiles(e.dataTransfer)) return;
    if (!e.defaultPrevented && e.dataTransfer !== null) e.dataTransfer.dropEffect = 'none';
    e.preventDefault();
  };
  const onDrop = (e: DragEvent) => {
    if (hasDraggedFiles(e.dataTransfer)) e.preventDefault();
  };
  target.addEventListener('dragover', onDragOver);
  target.addEventListener('drop', onDrop);
  return () => {
    target.removeEventListener('dragover', onDragOver);
    target.removeEventListener('drop', onDrop);
  };
}

/** 앱 루트(LiveApp) 마운트 동안 window에 전역 드롭 가드를 건다. */
export function useFileDropGuard(): void {
  useEffect(() => installFileDropGuard(window), []);
}
