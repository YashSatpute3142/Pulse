import { Reveal } from './Reveal.jsx';
import { Container } from './Container.jsx';
import { Eyebrow } from './Eyebrow.jsx';
import { Decorative, HowItFeelsAvatars } from './Visuals.jsx';

export function HowItFeels() {
  return (
    <section aria-labelledby="feels-title" className="border-y border-line bg-s1 py-16 md:py-24">
      <Container>
        <Reveal>
        <Eyebrow>How it feels</Eyebrow>
        <h2 id="feels-title" className="mt-4 max-w-[860px] font-display text-[26px] font-semibold leading-[1.2] text-ink md:text-[32px]">
          Made for a handful of people, not an audience: no public feed, no follower counts, and nothing moves unless someone is actually here.
        </h2>
        <Decorative className="mt-10"><HowItFeelsAvatars /></Decorative>
        </Reveal>
      </Container>
    </section>
  );
}
