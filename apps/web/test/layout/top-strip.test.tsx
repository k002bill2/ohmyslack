/**
 * compact 맨 위 띠(UI_STATES §2-16-4 「상단 띠」): iOS 홈 화면 앱은 화면 위 가운데의 전체 폭·불투명 고정 요소 색으로 상태 표시줄을 채우고
 * 시스템 흐림을 숨긴다. 의사 요소는 받아들이지 않는다(시뮬레이터 측정). 참고 출처: WebKit 공개 소스(LocalFrameView::fixedContainerEdges — 동작 확인만).
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { rulesOf, winnerIn } from '../helpers/css-cascade.js';
import { $, $$, boot, settle } from './tab-bar-harness.js';

afterEach(cleanup);

const RULES = rulesOf(['layout/layout.css', 'layout/refresh.css', 'pwa/pwa.css']);
const strip = () => $('.app-shell > .top-strip')!;
const at = (...props: string[]) => winnerIn(RULES, strip(), props);

describe('요소', () => {
  it.each(['/', '/c/c1', '/c/c1?thread=m1', '/saved', '/search', '/unreads', '/reminders', '/status', '/discover', '/dm/new', '/settings/sessions'])(
    'compact %s: 셸의 직계 자식 1개, 내용 없음, 접근성 트리에 없음',
    async (path) => {
      await boot({ path });
      expect($$('.top-strip')).toEqual([strip()]);
      expect(strip().getAttribute('aria-hidden')).toBe('true');
      expect(strip().childNodes).toHaveLength(0);
      expect(strip().tabIndex).toBe(-1);
    },
  );

  it.each([641, 900, 1440])('%ipx에는 없다', async (width) => {
    await boot({ width });
    expect($$('.top-strip')).toEqual([]);
  });
});

describe('모양', () => {
  const show = (screen: 'sidebar' | 'conversation-pane', offline = false) =>
    render(
      <div className="app-shell" data-layout="compact">
        <div className="connection-banner" hidden={!offline} />
        <div className={screen} />
        <div className="edge-underlay">
          <div className="sidebar" />
        </div>
        <div className="top-strip" />
      </div>,
    );

  it('맨 위에 고정된 전체 폭, 안전 영역이 0이어도 10px보다 높다', () => {
    show('sidebar');
    expect(at('position')).toBe('fixed');
    expect(at('inset')).toBe('0 0 auto');
    expect(at('margin', 'margin-inline', 'max-width', 'width', 'transform')).toBeUndefined();
    expect(at('height')).toMatch(/^\d+px$/u);
    expect(parseInt(at('height')!, 10)).toBeGreaterThan(10);
  });

  it('누를 수 없고, 색은 선언하되 칠하지 않아 머리의 글자·버튼·포커스 링을 가리지 않는다', () => {
    show('sidebar');
    expect(at('pointer-events')).toBe('none');
    expect(at('background-clip')).toBe('text');
    expect(at('-webkit-background-clip')).toBe('text');
    // 이 값들이 있으면 WebKit이 후보에서 빼거나 색을 읽지 못한다.
    expect(at('opacity', 'visibility', 'display', 'filter', 'backdrop-filter')).toBeUndefined();
  });

  it('화면의 다른 고정 요소보다 위, Dialog보다 아래', () => {
    show('sidebar');
    render(<div className="dialog-backdrop" />);
    const z = Number(at('z-index'));
    expect(z).toBeGreaterThan(2);
    expect(z).toBeLessThan(Number(winnerIn(RULES, $('.dialog-backdrop')!, ['z-index'])));
  });

  it('색은 그 화면 머리의 색: 공간 = 사이드바 면, 그 밖(하층에 사이드바가 깔린 대화 포함) = 앱 면', () => {
    const list = show('sidebar');
    expect(at('background-color', 'background')).toBe(winnerIn(RULES, $('.app-shell > .sidebar')!, ['background']));
    expect(at('background-color', 'background')).toBe('var(--bg-elevated)');
    list.unmount();
    show('conversation-pane');
    expect(at('background-color', 'background')).toBe('var(--bg-app)');
  });

  it('공간 위에 연결 배너가 보이면 맨 위는 앱 면이라 띠도 그 색이다', () => {
    show('sidebar', true);
    expect(at('background-color', 'background')).toBe('var(--bg-app)');
  });
});

describe('설치 안내 카드', () => {
  const show = (offline: boolean) =>
    render(
      <div className="app-shell" data-layout="compact">
        <div className="connection-banner" hidden={!offline} />
        <aside className="install-card" />
        <div className="sidebar" />
        <div className="top-strip" />
      </div>,
    );

  it('카드가 있으면 맨 위 면은 카드라 띠도 카드 색이다', () => {
    show(false);
    expect(at('background-color', 'background')).toBe(winnerIn(RULES, $('.install-card')!, ['background']));
    expect(at('background-color', 'background')).toBe('var(--bg-elevated)');
  });

  it('카드가 있어도 연결 배너가 보이면 띠는 앱 면이다', () => {
    show(true);
    expect(at('background-color', 'background')).toBe('var(--bg-app)');
  });

  it.each([
    ['/', true, 'var(--bg-elevated)'],
    ['/c/c1', false, 'var(--bg-app)'],
  ])('실제 셸 %s에서 설치 프롬프트를 받으면 카드 %s, 띠 %s', async (path, card, color) => {
    await boot({ path });
    act(() => {
      window.dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt: () => Promise.resolve() }));
    });
    await settle();
    expect($('.app-shell > .install-card') !== null).toBe(card);
    expect(at('background-color', 'background')).toBe(color);
  });
});
