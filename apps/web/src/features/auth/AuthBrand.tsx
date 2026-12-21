import { APP_NAME } from '../../ui/copy.js';

/** 앱 심볼(ADR-009, 영환님 Figma 원본) — 라이트/다크 2종, OS 색 구성표를 따른다(앱 자체 테마 설정 없음). */
export const AUTH_SYMBOL_SRC = { light: '/icons/symbol-light.svg', dark: '/icons/symbol-dark.svg' } as const;

/**
 * 로그인 전 카드 머리: 앱 심볼 + 워드마크 + 제목 + 보조 문구, 가운데 정렬.
 * 심볼은 장식이라 대체 텍스트를 비운다 — 워드마크는 텍스트로 읽히고, 접근 이름은 제목(h1)이 맡는다.
 */
export function AuthBrand({ title, intro }: { readonly title?: string; readonly intro?: string }) {
  return (
    <div className="auth-brand">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcSet={AUTH_SYMBOL_SRC.dark} />
        <img className="auth-symbol" src={AUTH_SYMBOL_SRC.light} alt="" width={60} height={56} />
      </picture>
      <p className="auth-wordmark">{APP_NAME}</p>
      {title !== undefined && <h1>{title}</h1>}
      {intro !== undefined && <p>{intro}</p>}
    </div>
  );
}
