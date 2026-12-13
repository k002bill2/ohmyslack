import type { Account } from '../../data';
import { MEMBER_ADMIN_COPY, SIDEBAR_COPY } from '../../ui/copy.js';

/**
 * 환경설정 「내 계정」 패널(2026-12-13 영환님 지시 — 사이드바 하단 계정 카드 이동): 이니셜 원형 + 표시 이름 + 역할, 아래 「로그아웃」.
 * 로그아웃은 확인 없이 바로(옛 사이드바 아이콘과 같은 동작).
 */
export function AccountPanel({ account, onLogout }: { readonly account: Account; readonly onLogout?: () => void }) {
  return (
    <div className="preferences-account">
      <div className="account-card">
        {/* 이니셜은 CSS `attr()`로 그린다 — 장식이라 텍스트 노드로 두면 표시 이름 텍스트 질의가 중복된다. */}
        <span className="account-avatar" aria-hidden="true" data-initial={Array.from(account.displayName)[0] ?? ''} />
        <span className="account-meta">
          <span className="account-name" title={account.displayName}>
            {account.displayName}
          </span>
          <span className="account-role">{MEMBER_ADMIN_COPY.roles[account.role]}</span>
        </span>
      </div>
      {onLogout !== undefined && (
        <button type="button" className="btn btn-secondary" onClick={onLogout}>
          {SIDEBAR_COPY.logout}
        </button>
      )}
    </div>
  );
}
