import { Link } from 'react-router-dom';
import { Wordmark } from '../../components/common/Logo.jsx';
import { Container } from './Container.jsx';
import { contactEmail } from './config.js';

const linkCls = 'inline-flex h-11 items-center text-sm text-ink-muted underline-offset-2 hover:text-ink hover:underline md:h-9';

export function Footer() {
  const email = contactEmail();
  return (
    <footer className="border-t border-line py-8">
      <Container className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
        <Wordmark width={80} />
        <nav aria-label="Footer" className="flex flex-wrap items-center gap-x-6">
          <Link to="/privacy" className={linkCls}>Privacy</Link>
          <Link to="/terms" className={linkCls}>Terms</Link>
          {email && <a href={`mailto:${email}`} target="_blank" rel="noopener noreferrer" className={linkCls}>Contact</a>}
        </nav>
        <p className="font-mono text-xs text-ink-faint">© 2026 Pulse</p>
      </Container>
    </footer>
  );
}
