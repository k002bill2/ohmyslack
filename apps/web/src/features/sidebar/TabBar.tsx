import { useLayoutEffect, useRef } from 'react';
import { SIDEBAR_SHELL_COPY } from './copy.js';
import { navLinks, type NavLinksProps } from './nav-links.js';

/**
 * compact 하단 바 「이동」(UI_STATES §2-16-4): 셸의 직계 자식 1개, 화면이 바뀌어도 남는다. 배치·면은 refresh.css `.tab-bar`.
 * 높이는 글자 크기에 따라 달라져 잰 값을 셸의 `--bar-h`에 쓴다(화면의 끝 여백이 읽는다). 측정할 수 없으면 CSS 초기값.
 */
export function TabBar(props: NavLinksProps) {
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = bar.current;
    const shell = el?.parentElement;
    if (el === null || shell == null || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => shell.style.setProperty('--bar-h', `${el.getBoundingClientRect().height}px`));
    observer.observe(el);
    return () => {
      observer.disconnect();
      shell.style.removeProperty('--bar-h');
    };
  }, []);
  const links = navLinks(props, false);
  return (
    <nav ref={bar} className="tab-bar" aria-label={SIDEBAR_SHELL_COPY.go}>
      <div className="sidebar-actions sidebar-bar">
        {links.main}
        {links.reminders}
        {links.status}
      </div>
    </nav>
  );
}
