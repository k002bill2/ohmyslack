import { BellIcon, BellOffIcon } from '../../ui/icons.js';
import { useThreadMuteToggle, type ThreadMuteDeps } from './use-thread-mute.js';

/**
 * CMP-40 스레드 패널 헤더 토글(UI_STATES §2-19-2): 동사 라벨이 상태(G-146), `aria-pressed` 없음, `title` = 같은 문구.
 * 요소는 하나 — 라벨·글리프만 바뀌어 누른 뒤 포커스가 버튼에 남는다(TMUTE-AC-09). 막힘은 `disabled` 대신 `aria-disabled`.
 */
export function ThreadMuteButton(props: ThreadMuteDeps) {
  const t = useThreadMuteToggle(props);
  return (
    <button
      type="button"
      className="thread-mute-btn"
      aria-label={t.label}
      title={t.label}
      {...(t.inert ? { 'aria-disabled': true } : {})}
      onClick={t.toggle}
    >
      {t.muted ? <BellOffIcon /> : <BellIcon />}
    </button>
  );
}
