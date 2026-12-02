/**
 * 북마크 글리프 — 16 격자에 직접 그린 단순 도형(Lucide `bookmark` 형태, ASSETS §8). 사이드바 「저장된 항목」 행·메시지 툴바 저장 버튼·「저장됨」 표지 공용.
 * 선은 `features/sidebar/icons.tsx`·툴바 아이콘과 같은 1.5·둥근 끝. 장식용(`aria-hidden`) — 접근 이름은 감싼 버튼·텍스트가 가진다.
 * 색은 `currentColor`, `filled`면 같은 색으로 채운다(저장됨 상태).
 */
export function BookmarkIcon({ filled = false, size = 16 }: { readonly filled?: boolean; readonly size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" data-icon="bookmark">
      <path fill={filled ? 'currentColor' : 'none'} d="M4.5 2.5h7a1 1 0 0 1 1 1v10L8 10.5l-4.5 3v-10a1 1 0 0 1 1-1z" />
    </svg>
  );
}
