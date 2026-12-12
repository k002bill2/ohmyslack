import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { ActionFailure, ActionResult } from '../../data';
import { SIDEBAR_FOLDER_ERROR_CODES } from '../../../../../packages/shared/src/sidebar-folders.js';
import { Dialog } from '../../ui/Dialog.js';
import { ErrorState } from '../../ui/ErrorState.js';
import { CANCEL_LABEL, DIALOG_CLOSE_LABEL } from '../../ui/copy.js';
import { failureText } from '../spaces';
import { SIDEBAR_FOLDER_COPY } from './copy.js';
import { validateFolderName } from './folders.js';

type NameError = { readonly kind: 'field'; readonly text: string } | { readonly kind: 'gone' } | { readonly kind: 'limit' } | { readonly kind: 'other'; readonly failure: ActionFailure };

/** 서버 실패 → Dialog 표시(§2-22-5). 409 두 코드는 입력란 오류, 404는 「이미 삭제된 폴더」, 나머지는 ErrorState. */
function nameFailure(f: ActionFailure): NameError {
  if (f.status === 409 && f.code === SIDEBAR_FOLDER_ERROR_CODES.nameTaken) return { kind: 'field', text: SIDEBAR_FOLDER_COPY.errors.nameTaken };
  if (f.status === 409 && f.code === SIDEBAR_FOLDER_ERROR_CODES.limit) return { kind: 'limit' };
  if (f.status === 404) return { kind: 'gone' };
  return { kind: 'other', failure: f };
}

const isComposing = (e: KeyboardEvent<HTMLInputElement>) => e.nativeEvent.isComposing || e.keyCode === 229 || e.key === 'Process';

export interface FolderNameDialogProps {
  readonly mode: 'create' | 'rename';
  readonly initialName?: string;
  /** 채널 메뉴에서 연 만들기(G-218 보조 문장). */
  readonly channelName?: string;
  /** 열 때 이미 상한(입력란 없이 상한 문장 + 「닫기」, 요청 0). */
  readonly atLimit?: boolean;
  /** 이름 바꾸기 대상이 프레임으로 사라짐 → 「이미 삭제된 폴더」 + 「닫기」만. */
  readonly gone?: boolean;
  readonly submit: (name: string) => Promise<ActionResult<unknown>>;
  /** 2xx 뒤(이름은 정규화된 값). */
  readonly onDone: (name: string) => void;
  readonly onClose: () => void;
}

/** 만들기·이름 바꾸기 Dialog(CMP-18 재사용, §2-22-5). `maxlength`는 쓰지 않는다(한글 조합 중 잘림). */
export function FolderNameDialog(props: FolderNameDialogProps) {
  const [name, setName] = useState(props.initialName ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<NameError | null>(props.atLimit === true ? { kind: 'limit' } : null);
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  useEffect(() => {
    if (props.mode === 'rename') input.current?.select();
  }, []);
  const gone = props.gone === true || error?.kind === 'gone';
  const limit = error?.kind === 'limit';
  const fieldError = error?.kind === 'field' ? error.text : null;

  const submit = async () => {
    if (busy) return;
    const checked = validateFolderName(name);
    if (!checked.ok) {
      setError({ kind: 'field', text: SIDEBAR_FOLDER_COPY.errors[checked.reason] });
      input.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const res = await props.submit(checked.name);
    setBusy(false);
    if (res.ok) return props.onDone(checked.name);
    setError(nameFailure(res));
    input.current?.focus();
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!isComposing(e)) void submit();
  };
  const title = props.mode === 'create' ? SIDEBAR_FOLDER_COPY.createTitle : SIDEBAR_FOLDER_COPY.renameTitle;
  const closeOnly = gone || limit;
  return (
    <Dialog title={title} onClose={props.onClose} busy={busy} {...(closeOnly ? {} : { initialFocus: input })}>
      {closeOnly ? (
        <>
          <p className="dialog-body folder-dialog-text">{gone ? SIDEBAR_FOLDER_COPY.gone : SIDEBAR_FOLDER_COPY.errors.limit}</p>
          <div className="dialog-actions">
            <button type="button" className="btn btn-secondary" onClick={props.onClose}>
              {DIALOG_CLOSE_LABEL}
            </button>
          </div>
        </>
      ) : (
        <form className="folder-name-form" onSubmit={onSubmit} noValidate>
          {props.channelName !== undefined && <p className="folder-dialog-text">{SIDEBAR_FOLDER_COPY.createFromChannel(props.channelName)}</p>}
          <label htmlFor={inputId}>{SIDEBAR_FOLDER_COPY.nameLabel}</label>
          <input
            ref={input}
            id={inputId}
            type="text"
            value={name}
            autoComplete="off"
            aria-invalid={fieldError !== null ? 'true' : undefined}
            aria-describedby={fieldError !== null ? `${hintId} ${errorId}` : hintId}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <p id={hintId} className="field-hint">
            {SIDEBAR_FOLDER_COPY.nameHint}
          </p>
          {fieldError !== null && (
            <p id={errorId} role="alert" className="field-error">
              {fieldError}
            </p>
          )}
          {error?.kind === 'other' && <ErrorState message={failureText(error.failure)} />}
          <div className="dialog-actions">
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={props.onClose}>
              {CANCEL_LABEL}
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {props.mode === 'create' ? SIDEBAR_FOLDER_COPY.createSubmit : SIDEBAR_FOLDER_COPY.renameSubmit}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

export interface FolderDeleteDialogProps {
  readonly name: string;
  readonly channelCount: number;
  readonly remove: () => Promise<ActionResult<null>>;
  readonly onDone: () => void;
  /** 404 — 이미 없음: 닫고 G-215 낭독(§2-22-7). */
  readonly onGone: () => void;
  readonly onClose: () => void;
  /** 대상 폴더가 프레임으로 사라짐 → 「이미 삭제된 폴더」 + 「닫기」만(§2-22-3). */
  readonly gone?: boolean;
}

/** 삭제 확인 Dialog(§2-22-7) — 채널 삭제 확인과 같은 busy·실패 규칙. */
export function FolderDeleteDialog(props: FolderDeleteDialogProps) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ActionFailure | null>(null);
  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    const res = await props.remove();
    setBusy(false);
    if (res.ok) props.onDone();
    else if (res.status === 404) props.onGone();
    else setFailure(res);
  };
  return (
    <Dialog title={SIDEBAR_FOLDER_COPY.deleteTitle} onClose={props.onClose} busy={busy}>
      {props.gone === true ? (
        <>
          <p className="dialog-body folder-dialog-text">{SIDEBAR_FOLDER_COPY.gone}</p>
          <div className="dialog-actions">
            <button type="button" className="btn btn-secondary" onClick={props.onClose}>
              {DIALOG_CLOSE_LABEL}
            </button>
          </div>
        </>
      ) : (
        <>
      <p className="dialog-body folder-dialog-text">{SIDEBAR_FOLDER_COPY.deleteBody(props.name, props.channelCount)}</p>
      {failure !== null && <ErrorState message={failureText(failure)} />}
      <div className="dialog-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={props.onClose}>
          {CANCEL_LABEL}
        </button>
        <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void confirm()}>
          {SIDEBAR_FOLDER_COPY.deleteConfirm}
        </button>
      </div>
        </>
      )}
    </Dialog>
  );
}
