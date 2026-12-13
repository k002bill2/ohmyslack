/**
 * W-11a 셸 아이콘(장식용, `aria-hidden`). 외부 아이콘 패키지·CDN 없이 직접 그린 단순 도형 — 색은 `currentColor`(토큰 글자색 상속).
 * 접근 이름은 항상 감싼 버튼·텍스트가 가진다.
 */
const BASE = {
  width: 16,
  height: 16,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: false,
} as const;

/** 앱 심볼: 둥근 사각 안 두 개의 엇갈린 반원(시안 01 로고 자리 — 앱 이름·로고 확정 전 임시 도형). */
export function AppMark() {
  return (
    <svg {...BASE} className="app-mark-glyph">
      <path d="M5 9.5a3 3 0 0 1 3-5" />
      <path d="M11 6.5a3 3 0 0 1-3 5" />
    </svg>
  );
}

/** 스레드 패널 토글(시안 01 헤더 오른쪽): 사각형 + 오른쪽 세로 구획. */
export function PanelRightIcon() {
  return (
    <svg {...BASE}>
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M10 2.5v11" />
    </svg>
  );
}

/** 검색(이동… 버튼, Lucide `search` 형태). */
export function SearchIcon() {
  return (
    <svg {...BASE}>
      <circle cx="7" cy="7" r="4.5" />
      <path d="m13.5 13.5-3.2-3.2" />
    </svg>
  );
}

/** 채널(Lucide `hash` 형태) — 「채널 찾기」. */
export function HashIcon() {
  return (
    <svg {...BASE}>
      <path d="M3 6h10M3 10h10M6.5 2.5 5 13.5M11 2.5l-1.5 11" />
    </svg>
  );
}

/** 대화(Lucide `message-square` 형태) — 「DM 시작」. */
export function MessageSquareIcon() {
  return (
    <svg {...BASE}>
      <path d="M13.5 10a1.5 1.5 0 0 1-1.5 1.5H5L2.5 14V3.5A1.5 1.5 0 0 1 4 2h8a1.5 1.5 0 0 1 1.5 1.5z" />
    </svg>
  );
}

/** 추가(Lucide `plus`) — 「채널 만들기」. */
export function PlusIcon() {
  return (
    <svg {...BASE}>
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

/** 설정(Lucide `settings` 단순형) — 「멤버 관리」. */
export function UsersIcon() {
  return (
    <svg {...BASE}>
      <circle cx="6" cy="5.5" r="2.5" />
      <path d="M1.5 13.5a4.5 4.5 0 0 1 9 0M11 3.2a2.5 2.5 0 0 1 0 4.6M12.5 9.6a4.5 4.5 0 0 1 2 3.9" />
    </svg>
  );
}

/** 로그아웃(Lucide `log-out`). */
export function LogOutIcon() {
  return (
    <svg {...BASE}>
      <path d="M6 13.5H3.5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1H6M10.5 11 13.5 8l-3-3M13.5 8H6" />
    </svg>
  );
}

/** 환경설정 톱니(Lucide `settings` 형태, ISC — 16 격자로 다시 그림). */
export function SettingsIcon() {
  return (
    <svg {...BASE}>
      <path d="M6.6 1.5h2.8l.4 1.8 1.2.7 1.8-.6 1.4 2.4-1.4 1.3v1.4l1.4 1.3-1.4 2.4-1.8-.6-1.2.7-.4 1.8H6.6l-.4-1.8-1.2-.7-1.8.6-1.4-2.4 1.4-1.3V7.1L1.8 5.8l1.4-2.4 1.8.6 1.2-.7z" />
      <circle cx="8" cy="8" r="2" />
    </svg>
  );
}

/** 사이드바 접기·펼치기(Lucide `panel-left` 형태). */
export function PanelLeftIcon() {
  return (
    <svg {...BASE}>
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M6 2.5v11" />
    </svg>
  );
}

/** 새 글(FR-MSG-14): 받은편지함 트레이 + 오른쪽 위 점(직접 그린 도형, 사이드바 「새 글」 행 전용). */
export function UnreadsIcon() {
  return (
    <svg {...BASE} data-icon="unreads">
      <path d="M2 9h3l1 2h4l1-2h3" />
      <path d="M9.5 3.5H4L2 9v3.5a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V9l-.6-1.8" />
      <circle cx="13" cy="3.5" r="1.5" />
    </svg>
  );
}

/** 폴더 펼침 화살표(Lucide `chevron-right` 형태, 16 격자 — 24 격자 `m9 18 6-6-6-6`의 2/3). 펼침이면 CSS가 90° 돌린다. */
export function ChevronRightIcon() {
  return (
    <svg {...BASE} className="space-folder-chevron">
      <path d="m6 12 4-4-4-4" />
    </svg>
  );
}

/** 레일 「폴더」 묶음(RAIL-FLY) — FolderPlusIcon에서 + 획만 뺀 같은 그리기. */
export function FolderIcon() {
  return (
    <svg {...BASE}>
      <path d="M13.33 13.33a1.33 1.33 0 0 0 1.34-1.33V5.33A1.33 1.33 0 0 0 13.33 4H8.07a1.33 1.33 0 0 1-1.13-.6L6.4 2.6A1.33 1.33 0 0 0 5.29 2H2.67a1.33 1.33 0 0 0-1.34 1.33V12a1.33 1.33 0 0 0 1.34 1.33Z" />
    </svg>
  );
}

/** 새 폴더(Lucide `folder-plus` 형태, 16 격자 — 24 격자 경로의 2/3). */
export function FolderPlusIcon() {
  return (
    <svg {...BASE}>
      <path d="M8 6.67v4" />
      <path d="M6 8.67h4" />
      <path d="M13.33 13.33a1.33 1.33 0 0 0 1.34-1.33V5.33A1.33 1.33 0 0 0 13.33 4H8.07a1.33 1.33 0 0 1-1.13-.6L6.4 2.6A1.33 1.33 0 0 0 5.29 2H2.67a1.33 1.33 0 0 0-1.34 1.33V12a1.33 1.33 0 0 0 1.34 1.33Z" />
    </svg>
  );
}

/** 폴더·채널 메뉴(Lucide `ellipsis` — 메시지 「더보기」(MessageItemToolbar)와 같은 채운 점 3개, 16 격자). */
export function EllipsisIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <g fill="currentColor">
        <circle cx="3.5" cy="8" r="1.2" />
        <circle cx="8" cy="8" r="1.2" />
        <circle cx="12.5" cy="8" r="1.2" />
      </g>
    </svg>
  );
}
