import './landing.css';
import { SkipLink } from '../../components/common/SkipLink.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { MarketingHeader } from './MarketingHeader.jsx';
import { Hero } from './Hero.jsx';
import { Container } from './Container.jsx';
import { Eyebrow } from './Eyebrow.jsx';
import { Reveal } from './Reveal.jsx';
import { FeatureRow } from './FeatureRow.jsx';
import { HowItFeels } from './HowItFeels.jsx';
import { ClosingCta } from './ClosingCta.jsx';
import { Footer } from './Footer.jsx';
import { FocusPanel, PollCanvasPanel, PresencePanel, PrivacyPanel } from './Visuals.jsx';

const FEATURES = [
  { side: 'right', eyebrow: '01 Live presence', title: 'See who’s around, and what they’re up to.',
    body: 'A dot shows who’s online. An optional Live Activity says what they’re doing, and only the friends you choose can see it.', visual: <PresencePanel /> },
  { side: 'left', eyebrow: '02 Focus rooms', title: 'Work side by side.',
    body: 'Start a shared timer, invite friends, and focus together. The timer is the same for everyone in the room.', visual: <FocusPanel /> },
  { side: 'right', eyebrow: '03 Polls and canvas', title: 'Decide and sketch together.',
    body: 'Drop a poll into the chat for a quick decision, or open a shared canvas and draw it out.', visual: <PollCanvasPanel /> },
  { side: 'left', eyebrow: '04 Private by default', title: 'You decide what others see.',
    body: 'Choose who sees you online, who sees your activity, and whether read receipts are on.',
    note: 'Messages are stored on our servers, so your history is there on every device you sign in on. Pulse is not end-to-end encrypted.', visual: <PrivacyPanel /> },
];

/** Public marketing page at `/` for signed-out visitors. Static sample content only: no API calls, no socket. */
export default function LandingPage() {
  useDocumentTitle('');
  return (
    <div className="min-h-dvh overflow-x-clip bg-canvas">
      <SkipLink />
      <MarketingHeader />
      <main id="main">
        <Hero />
        <section aria-labelledby="diff-title">
          <Container className="pb-4 pt-16 md:pb-8 md:pt-24 lg:pt-32">
            <Reveal>
              <Eyebrow>What’s different</Eyebrow>
              <h2 id="diff-title" className="mt-4 max-w-[760px] font-display text-[34px] font-semibold leading-[1.1] text-ink md:text-[48px]">A chat that shows you the room.</h2>
            </Reveal>
          </Container>
          {FEATURES.map((f) => <FeatureRow key={f.eyebrow} {...f} />)}
        </section>
        <HowItFeels />
        <ClosingCta />
      </main>
      <Footer />
    </div>
  );
}
