/** jsdom 레이아웃 대용: 목록 보이는 높이 300, 메시지 항목 100(안의 요소는 항목 위치), scrollTop은 [0, max]. */
export const ITEM = 100;
export const VIEW = 300;
const tops = new WeakMap<Element, number>();
const KEYS = ['scrollHeight', 'clientHeight', 'scrollTop', 'getBoundingClientRect'] as const;
const originals = KEYS.map((k) => [k, Object.getOwnPropertyDescriptor(Element.prototype, k)] as const);
const originalFocus = HTMLElement.prototype.focus;
const isList = (el: Element) => el.classList.contains('message-list');
const itemsOf = (el: Element) => [...el.children].filter((c) => c.matches('li[data-message-id]'));
const heightOf = (el: Element) => (isList(el) ? itemsOf(el).length * ITEM : 0);
const rect = (top: number, height: number) => ({ top, bottom: top + height, left: 0, right: 0, width: 0, height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
function layoutRect(this: Element): DOMRect {
  if (isList(this)) return rect(0, VIEW);
  const item = this.closest('.message-list > li[data-message-id]');
  const list = item?.parentElement ?? null;
  if (item === null || list === null) return rect(0, 0);
  return rect(itemsOf(list).indexOf(item) * ITEM - (tops.get(list) ?? 0), this === item ? ITEM : 0);
}

export function installLayout(): void {
  const define = (key: string, d: PropertyDescriptor) => Object.defineProperty(Element.prototype, key, { configurable: true, ...d });
  define('scrollHeight', { get(this: Element) { return heightOf(this); } });
  define('clientHeight', { get() { return VIEW; } });
  define('scrollTop', {
    get(this: Element) { return tops.get(this) ?? 0; },
    set(this: Element, v: number) { tops.set(this, Math.max(0, Math.min(v, heightOf(this) - VIEW))); },
  });
  define('getBoundingClientRect', { value: layoutRect });
}

/** 브라우저의 `focus()` 스크롤(jsdom에는 없다): 화면 밖 요소면 목록을 그 요소가 가운데 오게 옮기고 scroll을 낸다. */
export function installFocusScroll(): void {
  HTMLElement.prototype.focus = function focus(this: HTMLElement, options?: FocusOptions) {
    originalFocus.call(this, options);
    const list = this.closest('.message-list');
    if (options?.preventScroll === true || list === null) return;
    const { top, bottom } = this.getBoundingClientRect();
    if (top >= 0 && bottom <= VIEW) return;
    list.scrollTop += (top + bottom - VIEW) / 2;
    list.dispatchEvent(new Event('scroll'));
  };
}

/** 브라우저처럼 `inert` 안의 요소는 포커스를 받지 않는다(jsdom은 막지 않는다). 다른 `focus` 흉내 다음에 부른다. */
export function installInertFocus(): void {
  const focusNow = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function focus(this: HTMLElement, options?: FocusOptions) {
    if (this.closest('[inert]') === null) focusNow.call(this, options);
  };
}

export function restoreLayout(): void {
  HTMLElement.prototype.focus = originalFocus;
  for (const [key, d] of originals) {
    if (d === undefined) delete (Element.prototype as unknown as Record<string, unknown>)[key];
    else Object.defineProperty(Element.prototype, key, d);
  }
}
