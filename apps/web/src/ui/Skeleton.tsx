/**
 * CMP-17 Skeleton(UI_STATES §2-1): 로딩 자리를 실제 내용 모양으로 — 텍스트 줄(`lines`) 또는 목록 행(`rows`).
 * 면·반경·펄스는 공용 `.skeleton`(base.css), 크기는 `.skeleton-line`/`.skeleton-row`(기능 CSS가 `itemClassName`으로 덧씌울 수 있다).
 * 항목은 `aria-hidden`, 감싼 컨테이너가 `aria-busy="true"`(문구·낭독 없음). 이미 busy인 컨테이너 안이면 `busy={false}`.
 */
export interface SkeletonProps {
  readonly variant: 'lines' | 'rows';
  /** 항목 수(기본 3 — 명세 「텍스트 줄 3개」). */
  readonly count?: number;
  /** 앞에 짧은 머리 줄 1개(「새 글」 그룹 머리 자리). */
  readonly heading?: boolean;
  /** `ul`이면 항목은 `li`(이름 있는 목록 자리 — 로그인한 기기). */
  readonly as?: 'div' | 'ul';
  readonly label?: string;
  readonly busy?: boolean;
  readonly className?: string;
  readonly itemClassName?: string;
}

export function Skeleton({ variant, count = 3, heading = false, as = 'div', label, busy = true, className, itemClassName }: SkeletonProps) {
  const Item = as === 'ul' ? 'li' : 'div';
  const size = variant === 'lines' ? 'skeleton-line' : 'skeleton-row';
  const itemClass = ['skeleton', size, itemClassName].filter(Boolean).join(' ');
  const Wrapper = as;
  return (
    <Wrapper
      className={['skeleton-stack', `skeleton-stack-${variant}`, className].filter(Boolean).join(' ')}
      {...(busy ? { 'aria-busy': true } : {})}
      {...(label === undefined ? {} : { 'aria-label': label })}
    >
      {heading && <Item className="skeleton skeleton-line skeleton-heading" aria-hidden="true" />}
      {Array.from({ length: count }, (_, i) => (
        <Item key={i} className={itemClass} aria-hidden="true" />
      ))}
    </Wrapper>
  );
}
