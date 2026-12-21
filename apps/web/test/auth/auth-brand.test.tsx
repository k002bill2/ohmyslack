/**
 * 로그인·초대 카드 머리(ADR-009): 심볼(라이트/다크 OS 추종 <picture>) + 워드마크 「ohmyslack」 + 제목·안내.
 * 심볼은 장식(alt="")이고 워드마크는 텍스트로 읽힌다. 참고 출처: 영환님 Figma 원본(독자 제작).
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthBrand } from '../../src/features/auth/AuthBrand.js';
import { APP_NAME } from '../../src/ui/copy.js';

afterEach(cleanup);

describe('AuthBrand 심볼·워드마크(ADR-009)', () => {
  it('<picture>: 다크 source는 symbol-dark, 기본 img는 symbol-light(장식, 높이 56)', () => {
    const { container } = render(<AuthBrand title="로그인" intro="안내" />);
    const picture = container.querySelector('.auth-brand > picture');
    expect(picture).not.toBeNull();
    const source = picture?.querySelector('source');
    expect(source?.getAttribute('media')).toBe('(prefers-color-scheme: dark)');
    expect(source?.getAttribute('srcset')).toBe('/icons/symbol-dark.svg');
    const img = picture?.querySelector('img');
    expect(img?.getAttribute('src')).toBe('/icons/symbol-light.svg');
    expect(img?.getAttribute('alt')).toBe('');
    expect(img?.getAttribute('height')).toBe('56');
  });

  it('심볼 아래 워드마크 「ohmyslack」(장식 아님), 그 뒤 h1·안내 순서', () => {
    const { container } = render(<AuthBrand title="로그인" intro="안내" />);
    const wordmark = container.querySelector('p.auth-wordmark');
    expect(wordmark?.textContent).toBe(APP_NAME);
    expect(APP_NAME).toBe('ohmyslack');
    expect(wordmark?.getAttribute('aria-hidden')).toBeNull();
    const symbol = container.querySelector('img');
    const word = screen.getByText(APP_NAME);
    const heading = screen.getByRole('heading', { level: 1, name: '로그인' });
    const intro = screen.getByText('안내');
    const follows = (a: Element | null, b: Element): boolean => ((a?.compareDocumentPosition(b) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(symbol, word)).toBe(true);
    expect(follows(word, heading)).toBe(true);
    expect(follows(heading, intro)).toBe(true);
  });

  it('title·intro 없는 <AuthBrand />(초대 화면 분기): 워드마크만 있고 h1 없음', () => {
    render(<AuthBrand />);
    expect(screen.getByText(APP_NAME)).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  });
});
