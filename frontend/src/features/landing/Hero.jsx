import { Reveal } from './Reveal.jsx';
import { Container } from './Container.jsx';
import { Eyebrow } from './Eyebrow.jsx';
import { CtaLink } from './CtaLink.jsx';
import { ChatWindow, Decorative, LiveNowPanel } from './Visuals.jsx';

export function Hero() {
  return (
    <section aria-labelledby="hero-title" className="py-12 md:py-20 lg:py-24">
      <Container className="grid items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:gap-12 min-[1280px]:gap-16">
        <Reveal>
          <Eyebrow>Private chat for close friends.</Eyebrow>
          <h1 id="hero-title" className="mt-4 font-display text-[44px] font-semibold leading-[1.05] text-ink md:text-[56px] lg:text-[48px] min-[1280px]:text-[64px]">
            Chat that feels like you’re in the same room.
          </h1>
          <p className="mt-5 max-w-[560px] text-[17px] leading-[1.5] text-ink-muted md:text-[20px]">
            Pulse is a private chat for your close friends. See who’s around, what they’re up to, and share a focus timer, a poll or a canvas without leaving the conversation.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <CtaLink to="/register" arrow className="w-full sm:w-auto">Create account</CtaLink>
            <CtaLink to="/login" variant="secondary" className="w-full sm:w-auto">Sign in</CtaLink>
          </div>
          <p className="mt-4 text-[13px] text-ink-faint">Username, email and password. That’s all it takes.</p>
        </Reveal>
        <Reveal delay={150} from="right"><Decorative className="grid gap-4 min-[1280px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] min-[1280px]:items-stretch">
          <ChatWindow />
          <LiveNowPanel />
        </Decorative></Reveal>
      </Container>
    </section>
  );
}
