import { useLayoutEffect, useRef } from 'react';

/** Fade/lift-in when scrolled into view. Content is fully visible without IntersectionObserver or under
 *  prefers-reduced-motion (the element is never hidden in those cases). One-shot: it does not hide again. */
export function Reveal({ as: Tag = 'div', delay = 0, from = 'up', className, children, ...rest }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    el.dataset.reveal = 'hidden';
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { el.dataset.reveal = 'shown'; io.disconnect(); }
    }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <Tag ref={ref} data-from={from} style={delay ? { '--reveal-delay': `${delay}ms` } : undefined} className={className} {...rest}>
      {children}
    </Tag>
  );
}
