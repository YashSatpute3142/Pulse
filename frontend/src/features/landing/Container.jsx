import { cx } from '../../utils/cx.js';

/** Content max 1200 (box max 1440 incl. 120 padding), side padding 16 (mobile) → 32 → 64 → 120 at 1440 (spec 2). */
export function Container({ as: Tag = 'div', className, children, ...rest }) {
  return <Tag className={cx('mx-auto w-full max-w-[1440px] px-4 md:px-8 lg:px-16 min-[1440px]:px-[120px]', className)} {...rest}>{children}</Tag>;
}
