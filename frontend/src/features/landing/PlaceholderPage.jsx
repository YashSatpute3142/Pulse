import { Link } from 'react-router-dom';
import { Wordmark } from '../../components/common/Logo.jsx';
import { SkipLink } from '../../components/common/SkipLink.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';

/** Stand-in for /privacy and /terms (owner decision 2). Deliberately makes no legal claims. */
export function PlaceholderPage({ title }) {
  useDocumentTitle(title);
  return (
    <div className="min-h-dvh bg-canvas">
      <SkipLink />
      <main id="main" className="mx-auto flex min-h-dvh w-full max-w-[560px] flex-col justify-center gap-6 px-4 py-10">
        <Link to="/" aria-label="Pulse home" className="self-start"><Wordmark width={96} /></Link>
        <h1 className="font-display text-[34px] font-semibold leading-[1.1] text-ink">{title}</h1>
        <p className="text-[17px] leading-[1.5] text-ink-muted">The full text is coming. This page is a placeholder.</p>
        <Link to="/" className="text-sm font-medium text-accent-text underline-offset-2 hover:underline">Back to Pulse</Link>
      </main>
    </div>
  );
}
