import { useRef, useState, type DragEvent } from 'react';
import { droppedFiles, hasDraggedFiles } from './drop-files.js';

interface ComposerDropOptions {
  /** 첨부 가능(`onUpload` 있음)일 때만 핸들러를 붙인다. */
  readonly enabled: boolean;
  /** 칩이 가득 찼으면 강조하지 않고 `dropEffect='none'`, 드롭해도 추가하지 않는다. */
  readonly full: boolean;
  /** 떨어뜨린 파일 → 「파일 첨부」·붙여넣기와 같은 경로(`files.add`). */
  readonly onFiles: (files: File[]) => void;
}

/**
 * 작성기 카드 끌어다 놓기(포인터 보조 경로 — 키보드 경로는 「파일 첨부」 버튼).
 * `types`에 Files가 있을 때만 반응하고, 텍스트·링크 드래그는 기본 동작에 맡긴다.
 * dragenter/dragleave 깊이 카운터로 자식 요소 위를 지날 때 강조가 깜빡이지 않게 한다.
 */
export function useComposerDrop({ enabled, full, onFiles }: ComposerDropOptions) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  if (!enabled) return { dropping: false, handlers: {} };
  const reset = () => {
    depth.current = 0;
    setDragging(false);
  };
  const handlers = {
    onDragEnter: (e: DragEvent<HTMLElement>) => {
      if (!hasDraggedFiles(e.dataTransfer)) return;
      e.preventDefault();
      depth.current += 1;
      setDragging(true);
    },
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!hasDraggedFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = full ? 'none' : 'copy';
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      if (!hasDraggedFiles(e.dataTransfer)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      if (!hasDraggedFiles(e.dataTransfer)) return;
      e.preventDefault();
      reset();
      if (full) return;
      const files = droppedFiles(e.dataTransfer);
      if (files !== null) onFiles(files);
    },
  };
  return { dropping: dragging && !full, handlers };
}
