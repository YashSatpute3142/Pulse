import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { buttonClass } from '../../components/ui/buttonStyles.js';

/** Router link that looks like a Button (real <a>, so it can be opened in a new tab). */
export function CtaLink({ to, variant = 'primary', size = 'lg', arrow = false, className, children }) {
  return (
    <Link to={to} className={buttonClass({ variant, size, className })}>
      {children}{arrow && <ArrowRight size={18} strokeWidth={1.5} aria-hidden="true" />}
    </Link>
  );
}
