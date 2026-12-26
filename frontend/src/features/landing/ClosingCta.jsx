import { Reveal } from './Reveal.jsx';
import { Container } from './Container.jsx';
import { CtaLink } from './CtaLink.jsx';

export function ClosingCta() {
  return (
    <section aria-labelledby="closing-title" className="py-20 md:py-28">
      <Container>
        <Reveal>
        <h2 id="closing-title" className="max-w-[760px] font-display text-[34px] font-semibold leading-[1.1] text-ink md:text-[48px]">
          Start with the people you already talk to.
        </h2>
        <p className="mt-4 max-w-[560px] text-[17px] leading-[1.5] text-ink-muted md:text-[20px]">Create an account, add a few friends, and see who’s around.</p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <CtaLink to="/register" arrow className="w-full sm:w-auto">Create account</CtaLink>
          <CtaLink to="/login" variant="secondary" className="w-full sm:w-auto">Sign in</CtaLink>
        </div>
        </Reveal>
      </Container>
    </section>
  );
}
