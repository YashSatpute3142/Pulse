import { cx } from '../../utils/cx.js';

/** Mono label (spec: 12 px, uppercase, .04em, --text-muted). */
export function Eyebrow({ children, className }) {
  return <p className={cx('font-mono text-xs font-normal uppercase tracking-[0.04em] text-ink-muted', className)}>{children}</p>;
}
