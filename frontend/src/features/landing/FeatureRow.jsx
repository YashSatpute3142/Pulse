import { Reveal } from './Reveal.jsx';
import { Container } from './Container.jsx';
import { Eyebrow } from './Eyebrow.jsx';
import { Decorative } from './Visuals.jsx';
import { cx } from '../../utils/cx.js';

/** One feature: text + static visual panel. `side` is where the VISUAL sits on desktop; mobile always stacks text first. */
export function FeatureRow({ side = 'right', eyebrow, title, body, note, visual }) {
  return (
    <div className="py-8 md:py-16">
      <Container className="grid items-center gap-8 lg:grid-cols-2 lg:gap-16">
        <Reveal className={cx(side === 'left' && 'lg:order-2')}>
          <Eyebrow>{eyebrow}</Eyebrow>
          <h3 className="mt-3 font-display text-[26px] font-semibold leading-[1.15] text-ink md:text-[32px]">{title}</h3>
          <p className="mt-4 max-w-[520px] text-[17px] leading-[1.5] text-ink-muted md:text-[20px]">{body}</p>
          {note && <p className="mt-4 max-w-[520px] text-[13px] leading-[1.5] text-ink-muted">{note}</p>}
        </Reveal>
        <Reveal delay={120} from={side === 'left' ? 'left' : 'right'} className={cx(side === 'left' && 'lg:order-1')}>
          <Decorative className="rounded-xl border border-line bg-s1 p-6 md:p-8">{visual}</Decorative>
        </Reveal>
      </Container>
    </div>
  );
}
