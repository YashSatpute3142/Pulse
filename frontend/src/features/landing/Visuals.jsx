import { Pencil, Eraser, Undo2, Redo2, Lock, Eye, Activity as ActivityIcon, Check } from 'lucide-react';
import { Avatar } from '../../components/ui/Avatar.jsx';
import { Toggle } from '../../components/ui/Toggle.jsx';
import { ActivityCard } from '../activity/components/ActivityCard.jsx';
import { TimerRing } from '../focus/components/TimerRing.jsx';
import { activityMeta } from '../activity/constants.js';
import { cx } from '../../utils/cx.js';

// Everything on this page is static sample content built from the real components: no API calls, no socket.
const NOW = Date.parse('2026-01-01T12:00:00Z');
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const MIRA = { id: 'sample-mira', displayName: 'Mira' };
const DEV = { id: 'sample-dev', displayName: 'Dev' };

/** Decorative visual: hidden from assistive tech and not focusable or clickable. */
export function Decorative({ className, children }) {
  return <div aria-hidden="true" inert className={cx('select-none', className)}>{children}</div>;
}

const Bubble = ({ own, children }) => (
  <div className={cx('flex', own ? 'justify-end' : 'justify-start')}>
    <p className={cx('max-w-[85%] rounded-lg px-3.5 py-2.5 text-[15px] leading-snug', own ? 'bg-accent text-on-accent' : 'bg-s3 text-ink')}>{children}</p>
  </div>
);

export function ChatWindow() {
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-line bg-s1">
      <div className="flex items-center gap-3 border-b border-line px-4 py-3">
        <Avatar name="Mira" size={36} presence="online" ringClass="ring-s1" />
        <div><p className="text-[15px] font-semibold text-ink">Mira</p><p className="text-[13px] text-ink-muted">Online</p></div>
      </div>
      <div className="flex flex-col gap-2.5 p-4 md:p-5">
        <Bubble>Library closes at 9. Want to do a session at 7?</Bubble>
        <Bubble own>Yes. 45 minutes, then a break?</Bubble>
        <Bubble>Perfect. Room is up, joining?</Bubble>
      </div>
    </div>
  );
}

export function LiveNowPanel() {
  const { Icon: Music } = activityMeta('music');
  return (
    <div className="min-w-0 rounded-xl border border-line bg-s1 p-4">
      <p className="mb-3 flex items-center gap-2 font-mono text-xs uppercase tracking-[0.04em] text-ink-muted">
        <span className="relative inline-block size-2 rounded-full bg-live">
          <span data-pulse className="absolute inset-0 rounded-full border border-live animate-pulse-ring" />
        </span>
        Live now
      </p>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <ActivityCard user={MIRA} presence="online" now={NOW} activity={{ type: 'studying', label: 'Organic Chem', startedAt: ago(12) }} />
        <div className="hidden min-[1280px]:block">
          <ActivityCard user={DEV} presence="away" now={NOW} activity={{ type: 'music', label: 'Lo-fi, no talking', startedAt: ago(35) }} />
        </div>
        <div className="flex items-center gap-3 rounded-lg border border-line bg-s2 p-4">
          <span className="grid size-7 shrink-0 place-items-center rounded-sm bg-s3 text-ink"><Music size={16} strokeWidth={1.5} aria-hidden="true" /></span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold text-ink">Library session</p>
            <p className="font-mono text-xs text-ink-muted">Focus room</p>
          </div>
          <span className="font-mono text-[22px] leading-none text-ink">18:42</span>
        </div>
      </div>
    </div>
  );
}

export function PresencePanel() {
  const rows = [
    { name: 'Mira', status: 'online', text: 'Studying · Organic Chem' },
    { name: 'Dev', status: 'away', text: 'Music · Lo-fi, no talking' },
    { name: 'Noor', status: 'offline', text: 'Activity hidden' },
  ];
  return (
    <ul className="grid gap-3">
      {rows.map((r) => (
        <li key={r.name} className="flex items-center gap-3 rounded-lg border border-line bg-s2 p-3">
          <Avatar name={r.name} size={42} presence={r.status} ringClass="ring-s2" />
          <div className="min-w-0"><p className="text-[15px] font-semibold text-ink">{r.name}</p><p className="truncate text-[13px] text-ink-muted">{r.text}</p></div>
        </li>
      ))}
    </ul>
  );
}

export function FocusPanel() {
  const room = { durationSec: 45 * 60, status: 'running', endsAt: new Date(NOW + 18 * 60000 + 42000).toISOString() };
  return (
    <div className="grid gap-5">
      <div className="mx-auto w-full max-w-[220px]"><TimerRing room={room} remaining={(18 * 60 + 42) * 1000} compact /></div>
      <div className="flex items-center justify-center">
        {['Mira', 'Dev', 'Noor'].map((n, i) => (
          <Avatar key={n} name={n} size={36} className={i ? '-ml-2' : ''} ringClass="ring-s1" />
        ))}
        <span className="ml-3 text-[13px] text-ink-muted">3 in the room</span>
      </div>
    </div>
  );
}

export function PollCanvasPanel() {
  const opts = [{ t: 'Library', pct: 62, mine: true }, { t: 'Study hall', pct: 25 }, { t: 'Cafe', pct: 13 }];
  return (
    <div className="grid gap-5">
      <div className="rounded-lg border border-line bg-s2 p-4">
        <p className="text-[15px] font-semibold text-ink">Where do we meet?</p>
        <ul className="mt-3 grid gap-2">
          {opts.map((o) => (
            <li key={o.t} className="relative overflow-hidden rounded-md border border-control px-3 py-2.5 text-sm text-ink">
              <span className="absolute inset-y-0 left-0 bg-s3" style={{ width: `${o.pct}%` }} />
              <span className="relative flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">{o.mine && <Check size={16} strokeWidth={1.5} aria-hidden="true" />}{o.t}</span>
                <span className="font-mono text-xs text-ink-muted">{o.pct}%</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div className="rounded-lg border border-line bg-s2 p-3">
        <div className="mb-3 flex gap-1.5 text-ink-muted">
          {[Pencil, Eraser, Undo2, Redo2].map((I, i) => (
            <span key={i} className={cx('grid size-9 place-items-center rounded-md', i === 0 && 'bg-s3 text-ink')}><I size={18} strokeWidth={1.5} aria-hidden="true" /></span>
          ))}
        </div>
        <svg viewBox="0 0 320 120" className="block w-full rounded-md border border-line bg-canvas" aria-hidden="true">
          <path d="M20 90 C60 20 100 110 140 50 S220 20 300 70" fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
          <rect x="40" y="26" width="64" height="40" rx="6" fill="none" stroke="var(--text-muted)" strokeWidth="2" />
        </svg>
      </div>
    </div>
  );
}

export function PrivacyPanel() {
  const rows = [
    { Icon: Eye, label: 'Show when I’m online', on: true },
    { Icon: ActivityIcon, label: 'Show my activity to friends', on: true },
    { Icon: Lock, label: 'Send read receipts', on: false },
  ];
  return (
    <ul className="grid gap-3">
      {rows.map(({ Icon, label, on }) => (
        <li key={label} className="flex items-center gap-3 rounded-lg border border-line bg-s2 p-4">
          <Icon size={18} strokeWidth={1.5} className="shrink-0 text-ink-muted" aria-hidden="true" />
          <span className="flex-1 text-[15px] text-ink">{label}</span>
          <Toggle checked={on} onChange={() => {}} label={label} />
        </li>
      ))}
    </ul>
  );
}

export function HowItFeelsAvatars() {
  const rows = [['Mira', 'online', 'Online'], ['Dev', 'away', 'Away'], ['Noor', 'offline', 'Offline']];
  return (
    <ul className="flex flex-wrap gap-x-8 gap-y-4">
      {rows.map(([name, status, label]) => (
        <li key={name} className="flex items-center gap-3">
          <Avatar name={name} size={48} presence={status} ringClass="ring-s1" />
          <span className="text-[15px] text-ink"><span className="block font-semibold">{name}</span><span className="text-ink-muted">{label}</span></span>
        </li>
      ))}
    </ul>
  );
}
