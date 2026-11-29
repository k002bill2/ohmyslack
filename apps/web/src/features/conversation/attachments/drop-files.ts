import { named } from './clipboard-files.js';

/** 끌어다 놓기 판정에 쓰는 `DataTransfer` 모양(부분집합 — 테스트에서 흉내 낼 수 있게). */
export interface DropLike {
  readonly files: ArrayLike<File>;
  readonly items?: ArrayLike<{ readonly kind: string; getAsFile(): File | null }>;
}

/** 드래그 중인 것이 파일이면 true(`types`에 `'Files'`). 텍스트·링크 드래그는 false — 기본 동작에 맡긴다. */
export function hasDraggedFiles(data: { readonly types: ArrayLike<string> } | null): boolean {
  return data !== null && Array.from(data.types).includes('Files');
}

/**
 * 작성기에 떨어뜨린 파일들. 없으면 null.
 * - 파일은 `files` 우선, 비면 `items`의 `kind === 'file'` → `getAsFile()`(null 제외).
 * - 붙여넣기와 달리 텍스트 우선 규칙은 없다(드롭은 항상 파일 우선).
 * - 허용 이미지 이름 보정은 붙여넣기와 같은 규칙. 허용 형식·용량·개수 판정은 하지 않는다(첨부 초안 저장소 규칙).
 */
export function droppedFiles(data: DropLike | null): File[] | null {
  if (data === null) return null;
  const direct = Array.from(data.files);
  const files =
    direct.length > 0
      ? direct
      : Array.from(data.items ?? [])
          .filter((item) => item.kind === 'file')
          .map((item) => item.getAsFile())
          .filter((f): f is File => f !== null);
  return files.length === 0 ? null : files.map(named);
}
