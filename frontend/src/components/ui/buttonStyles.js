import { cx } from '../../utils/cx.js';

export const buttonVariants = {
  primary: 'bg-accent text-on-accent [@media(hover:hover)]:hover:bg-accent-hover',
  secondary: 'border border-control text-ink [@media(hover:hover)]:hover:bg-s3',
  ghost: 'text-ink-muted [@media(hover:hover)]:hover:bg-s3 [@media(hover:hover)]:hover:text-ink',
  danger: 'border border-danger text-danger [@media(hover:hover)]:hover:bg-s3',
};
// lg (48 high) is for marketing pages; the app uses md and sm.
export const buttonSizes = { lg: 'h-12 px-6 text-[15px] font-semibold', md: 'h-9 px-4', sm: 'h-[30px] px-3' };

/** Shared by <Button> and by links that must look like buttons (landing page). */
export const buttonClass = ({ variant = 'primary', size = 'md', className } = {}) => cx(
  'relative inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors duration-[120ms] active:opacity-90',
  'hit-coarse disabled:opacity-50 disabled:pointer-events-none',
  buttonVariants[variant], buttonSizes[size], className,
);
