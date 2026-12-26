import { forwardRef } from 'react';
import { cx } from '../../utils/cx.js';
import { buttonClass } from './buttonStyles.js';
import { Spinner } from './Spinner.jsx';

// Loading keeps width (content stays invisible beneath the spinner) and sets aria-busy.
export const Button = forwardRef(function Button(
  { variant = 'primary', size = 'md', loading = false, disabled, className, children, type = 'button', ...rest }, ref,
) {
  const off = disabled || loading;
  return (
    <button
      ref={ref}
      type={type}
      aria-busy={loading || undefined}
      disabled={disabled}
      aria-disabled={loading || undefined}
      onClick={off ? (e) => e.preventDefault() : rest.onClick}
      {...{ ...rest, onClick: off ? (e) => e.preventDefault() : rest.onClick }}
      className={cx(buttonClass({ variant, size, className }), loading && 'pointer-events-none')}
    >
      <span className={cx('inline-flex items-center gap-2', loading && 'invisible')}>{children}</span>
      {loading && <span className="absolute inset-0 grid place-items-center"><Spinner /></span>}
    </button>
  );
});
