/**
 * 진행 현황 글리프(DESIGN_REFERENCE §3-4, UI_STATES §2-24-10) — Lucide 24 격자 경로를 그대로 옮긴 inline SVG(ISC, 네트워크 요청 0).
 * 장식용(`aria-hidden`), 색은 `currentColor`. 모양으로 6종 구분(색만 금지) — 회전 애니메이션 0. `waiting`은 공용 `ClockIcon` 재사용.
 */
import type { StatusBoardItemView } from '../../data';
import { ClockIcon } from '../../ui/icons.js';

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

/** 사이드바 행(Lucide `activity`). */
export function ActivityIcon({ size = 16 }: { readonly size?: number }) {
  return (
    <svg {...BASE} width={size} height={size} data-icon="activity">
      <path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2" />
    </svg>
  );
}

/** `running`(Lucide `circle-play`). */
export function CirclePlayIcon({ size = 16 }: { readonly size?: number }) {
  return (
    <svg {...BASE} width={size} height={size} data-icon="circle-play">
      <path d="M9 9.003a1 1 0 0 1 1.517-.859l4.997 2.997a1 1 0 0 1 0 1.718l-4.997 2.997A1 1 0 0 1 9 14.996z" />
      <circle cx="12" cy="12" r="10" />
    </svg>
  );
}

/** `queued`(Lucide `circle-dashed`). */
export function CircleDashedIcon({ size = 16 }: { readonly size?: number }) {
  return (
    <svg {...BASE} width={size} height={size} data-icon="circle-dashed">
      <path d="M10.1 2.182a10 10 0 0 1 3.8 0" />
      <path d="M13.9 21.818a10 10 0 0 1-3.8 0" />
      <path d="M17.609 3.721a10 10 0 0 1 2.69 2.7" />
      <path d="M2.182 13.9a10 10 0 0 1 0-3.8" />
      <path d="M20.279 17.609a10 10 0 0 1-2.7 2.69" />
      <path d="M21.818 10.1a10 10 0 0 1 0 3.8" />
      <path d="M3.721 6.391a10 10 0 0 1 2.7-2.69" />
      <path d="M6.391 20.279a10 10 0 0 1-2.69-2.7" />
    </svg>
  );
}

/** `failed`(Lucide `circle-x`). */
export function CircleXIcon({ size = 16 }: { readonly size?: number }) {
  return (
    <svg {...BASE} width={size} height={size} data-icon="circle-x">
      <circle cx="12" cy="12" r="10" />
      <path d="m15 9-6 6" />
      <path d="m9 9 6 6" />
    </svg>
  );
}

/** `attention`·끊김 줄 경고(Lucide `triangle-alert`). */
export function TriangleAlertIcon({ size = 16 }: { readonly size?: number }) {
  return (
    <svg {...BASE} width={size} height={size} data-icon="triangle-alert">
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

/** `done`(Lucide `circle-check`). */
export function CircleCheckIcon({ size = 16 }: { readonly size?: number }) {
  return (
    <svg {...BASE} width={size} height={size} data-icon="circle-check">
      <circle cx="12" cy="12" r="10" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

/** 「Orca에서 보기」 성공(Lucide `check`). */
export function CheckIcon({ size = 16 }: { readonly size?: number }) {
  return (
    <svg {...BASE} width={size} height={size} data-icon="check">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

/** 「Orca에서 보기」 실패 — 다시 누를 수 있음(Lucide `refresh-cw`, 회전 없음). */
export function RefreshIcon({ size = 16 }: { readonly size?: number }) {
  return (
    <svg {...BASE} width={size} height={size} data-icon="refresh-cw">
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M8 16H3v5" />
    </svg>
  );
}

/** 상태 → 글리프(§2-24-10 표). */
export function StateGlyph({ state }: { readonly state: StatusBoardItemView['state'] }) {
  switch (state) {
    case 'running':
      return <CirclePlayIcon />;
    case 'queued':
      return <CircleDashedIcon />;
    case 'waiting':
      return <ClockIcon />;
    case 'failed':
      return <CircleXIcon />;
    case 'attention':
      return <TriangleAlertIcon />;
    case 'done':
      return <CircleCheckIcon />;
  }
}
