/**
 * 공용 글리프(ASSETS §8, DESIGN_REFERENCE §3-4) — Lucide 24 격자 경로를 그대로 옮긴 inline SVG(ISC, 네트워크 요청 0).
 * 장식용(`aria-hidden`) — 접근 이름은 감싼 버튼·텍스트가 가진다. 색은 `currentColor`.
 */
const BASE = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: false,
} as const;

/**
 * 닫기 X(D §6 아이콘 표 「닫기 / 뒤로」 `x`) — 16 격자 선 1.5. 스레드·Dialog·문서 미리보기·compact 화면 머리 닫기 공통.
 * 접근 이름·title 「닫기」는 감싼 버튼이 가진다.
 */
export function CloseIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** 뒤로 ‹(D §6 아이콘 표 「닫기 / 뒤로」 `chevron-left`) — compact 대화·스레드 머리 공통. 접근 이름·title 「뒤로」는 감싼 버튼이 가진다. */
export function BackIcon() {
  return (
    <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true" focusable="false">
      <path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** 종(Lucide `bell`) — 스레드 알림 켜짐(CMP-40). */
export function BellIcon({ size = 16 }: { readonly size?: number }) {
  return (
    <svg {...BASE} width={size} height={size} data-icon="bell">
      <path d="M10.268 21a2 2 0 0 0 3.464 0" />
      <path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326" />
    </svg>
  );
}

/** 사람(Lucide `user`) — 환경설정 「내 계정」 탭(CMP-34). */
export function UserIcon({ size = 16 }: { readonly size?: number }) {
  return (
    <svg {...BASE} width={size} height={size} data-icon="user">
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

/** 시계(Lucide `clock`) — 나중에 알림 표지 15px·사이드바 행 16px(CMP-41). */
export function ClockIcon({ size = 16 }: { readonly size?: number }) {
  return (
    <svg {...BASE} width={size} height={size} data-icon="clock">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </svg>
  );
}

/** 사선 그은 종(Lucide `bell-off`) — 스레드 알림 꺼짐(CMP-40). */
export function BellOffIcon({ size = 16 }: { readonly size?: number }) {
  return (
    <svg {...BASE} width={size} height={size} data-icon="bell-off">
      <path d="M10.268 21a2 2 0 0 0 3.464 0" />
      <path d="M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742" />
      <path d="m2 2 20 20" />
      <path d="M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05" />
    </svg>
  );
}
