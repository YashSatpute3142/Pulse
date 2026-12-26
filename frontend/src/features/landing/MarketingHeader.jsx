import { Link } from 'react-router-dom';
import { Wordmark } from '../../components/common/Logo.jsx';
import { CtaLink } from './CtaLink.jsx';
import { Container } from './Container.jsx';

export function MarketingHeader() {
  return (
    <header className="border-b border-line">
      <Container className="flex h-16 items-center justify-between md:h-20">
        <Link to="/" aria-label="Pulse home"><Wordmark width={96} /></Link>
        <nav aria-label="Account" className="flex items-center gap-2">
          <CtaLink to="/login" variant="ghost" size="md" className="h-11 text-[15px] font-semibold md:h-10">Sign in</CtaLink>
          <CtaLink to="/register" variant="primary" size="md" className="h-11 text-[15px] font-semibold md:h-10">Create account</CtaLink>
        </nav>
      </Container>
    </header>
  );
}
