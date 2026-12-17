import { useRef } from 'react';
import { ATTACHMENT_COPY, DOCUMENT_KIND_COPY } from '../../../ui/copy.js';
import { CodeCopyIcon } from '../code-copy-icons.js';
import { formatBytes, type ComposerChip } from './composer-upload.js';
import { ChipLead } from './ChipLead.js';
import { COMPOSER_ACCEPT, composerDocumentKind } from './file-kinds.js';
import { FileName } from './FileName.js';
import './attachments.css';

export interface ComposerAttachmentsProps {
  readonly chips: readonly ComposerChip[];
  readonly full: boolean;
  readonly uploading: boolean;
  readonly onAdd: (files: readonly File[]) => void;
  readonly onRemove: (key: number) => void;
  readonly onRetry: (key: number) => void;
  /** 마지막 칩이 사라졌을 때 포커스 대상(작성기 입력란, UI_STATES §2-13 「사라진 트리거」). */
  readonly onEmptied?: () => void;
}

/**
 * Composer 첨부(이미지·문서 업로드, UI_STATES §2-6·§2-13): 「파일 첨부」 버튼(G-53) + 칩 + 실패 알림 1개(`role="alert"`).
 * 이미지 칩 = 썸네일·파일명·크기 한 줄. 문서 칩 = 형식 타일 + [파일명 / 「{형식} · {크기}」] — 업로드 중 표시는 타일 모서리 스피너,
 * 「업로드 중」 문구는 스크린리더 전용으로 남긴다.
 * 제거 뒤 포커스: 다음 칩의 「첨부 제거」 → 없으면 이전 칩 → 없으면 입력란.
 */
export function ComposerAttachments({ chips, full, uploading, onAdd, onRemove, onRetry, onEmptied }: ComposerAttachmentsProps) {
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const removeAndRefocus = (key: number) => {
    const index = chips.findIndex((c) => c.key === key);
    const target = chips[index + 1] ?? chips[index - 1];
    onRemove(key);
    if (target === undefined) {
      onEmptied?.();
      return;
    }
    // 다음 렌더 뒤에도 남는 칩의 제거 버튼(키로 찾는다).
    queueMicrotask(() => list.current?.querySelector<HTMLButtonElement>(`[data-chip-key="${target.key}"]`)?.focus());
  };
  const failed = chips.filter((c) => c.status === 'failed');
  const lastFailed = failed[failed.length - 1];
  return (
    <div className="composer-attachments">
      <input
        ref={input}
        type="file"
        className="visually-hidden"
        accept={COMPOSER_ACCEPT}
        multiple
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          onAdd(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
      {/* R4 시안: 작성기 아래 줄 아이콘 버튼(`paperclip`, 접근 이름·툴팁 = 「파일 첨부」 G-53). */}
      <button
        type="button"
        className="composer-tool composer-attach"
        aria-label={ATTACHMENT_COPY.attach}
        title={ATTACHMENT_COPY.attach}
        disabled={full}
        onClick={() => input.current?.click()}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
          <path
            d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {chips.length > 0 && (
        <ul ref={list} className="composer-chips" aria-busy={uploading}>
          {chips.map((c) => {
            const docKind = c.kind === 'image' ? null : composerDocumentKind(c.file.name);
            const size = <span className="composer-chip-size">{formatBytes(c.file.size)}</span>;
            return (
              <li key={c.key} className={`composer-chip composer-chip-${c.status}`} aria-busy={c.status === 'uploading'}>
                <ChipLead chip={c} />
                {docKind === null ? (
                  <>
                    <FileName name={c.file.name} base="composer-chip-name" />
                    {size}
                  </>
                ) : (
                  <span className="composer-chip-main">
                    <FileName name={c.file.name} base="composer-chip-name" />
                    <span className="composer-chip-meta">
                      <span className="composer-chip-format">{DOCUMENT_KIND_COPY[docKind]}</span>
                      <span className="composer-chip-sep" aria-hidden="true">
                        ·
                      </span>
                      {size}
                    </span>
                  </span>
                )}
                {c.status === 'uploading' && (
                  <span className={docKind === null ? 'composer-chip-state' : 'composer-chip-state visually-hidden'}>
                    {docKind === null && <span className="composer-chip-progress" aria-hidden="true" />}
                    {ATTACHMENT_COPY.uploading}
                  </span>
                )}
                <button
                  type="button"
                  className="msg-action"
                  data-chip-key={c.key}
                  aria-label={`${ATTACHMENT_COPY.remove}: ${c.file.name}`}
                  title={ATTACHMENT_COPY.remove}
                  onClick={() => removeAndRefocus(c.key)}
                >
                  <CodeCopyIcon name="x" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {lastFailed !== undefined && (
        <div className="composer-attach-error" role="alert">
          <span>{lastFailed.error ?? ATTACHMENT_COPY.unsupported}</span>
          {lastFailed.retryable !== false && (
            <button type="button" className="msg-action" onClick={() => onRetry(lastFailed.key)}>
              {ATTACHMENT_COPY.retry}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
