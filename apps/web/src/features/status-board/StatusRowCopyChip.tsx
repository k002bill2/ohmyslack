import { useEffect, useState } from 'react';
import { COPY_NOTE_MS, writeClipboard } from '../conversation';
import { MESSAGE_MENU_COPY, STATUS_BOARD_COPY } from '../../ui/copy.js';

type CopyNote = 'copied' | 'failed' | null;
const STATUS_TEXT = { copied: STATUS_BOARD_COPY.copied, failed: MESSAGE_MENU_COPY.copyFailed } as const;

/**
 * 진행 현황 행 「번호 칩」(UI_STATES §2-24-3 구성 6): 보이는 글자 = `copy` 값, 누르면 그 값만 복사(행 이동 0 — 링크 밖 형제).
 * 세 글자(번호·복사됨·실패)를 한 그리드 칸에 겹쳐 두고 보이는 것만 바꿔 폭이 줄거나 흔들리지 않는다(폭 = 가장 긴 글자).
 * 접근 이름·툴팁은 「{copy} 복사」로 고정, 결과 낭독은 늘 렌더되는 role=status(코드 블록 복사 선례). `tick`은 연속 클릭마다 1600ms를 다시 센다.
 */
export function StatusRowCopyChip({ code }: { readonly code: string }) {
  const [state, setState] = useState<{ readonly note: CopyNote; readonly tick: number }>({ note: null, tick: 0 });
  const { note, tick } = state;
  useEffect(() => {
    if (note === null) return;
    const t = setTimeout(() => setState((s) => ({ note: null, tick: s.tick })), COPY_NOTE_MS);
    return () => clearTimeout(t);
  }, [note, tick]);
  const copy = () => {
    void writeClipboard(code).then((ok) => setState((s) => ({ note: ok ? 'copied' : 'failed', tick: s.tick + 1 })));
  };
  const label = STATUS_BOARD_COPY.copyLabel(code);
  const faces = [
    ['idle', code],
    ['copied', STATUS_BOARD_COPY.copied],
    ['failed', STATUS_BOARD_COPY.copyFailedShort],
  ] as const;
  const active = note ?? 'idle';
  return (
    <>
      <button type="button" className="status-row-copy" aria-label={label} title={label} data-state={active} onClick={copy}>
        {faces.map(([key, text]) => (
          <span key={key} className="status-row-copy-face" data-face={key} data-active={key === active ? '' : undefined} aria-hidden="true">
            {text}
          </span>
        ))}
      </button>
      <span className="visually-hidden" role="status">
        {note === null ? '' : STATUS_TEXT[note]}
      </span>
    </>
  );
}
