import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Providers } from '../../app/providers.jsx';
import { routes } from '../../app/router.jsx';
import { tokenStore } from '../../api/tokenStore.js';
import { FakeWebSocket, ME, json, routeFetch, setViewport } from '../../test/helpers.js';
import { contactEmail } from './config.js';

const unauth = json(401, { error: { code: 'UNAUTHENTICATED', message: 'no session' } });

function renderAt(path) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const view = render(<Providers><RouterProvider router={router} /></Providers>);
  return { router, ...view };
}
const signedOut = () => routeFetch({ 'POST /auth/refresh': unauth });

beforeEach(() => {
  tokenStore.clear(); localStorage.clear(); FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  setViewport(1440);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('landing page', () => {
  it.each(['dark', 'light'])('renders in the %s theme with one H1 and ordered headings', async (theme) => {
    localStorage.setItem('pulse-theme', theme);
    signedOut();
    renderAt('/');
    await screen.findByRole('heading', { level: 1, name: 'Chat that feels like you’re in the same room.' });
    expect(document.documentElement.dataset.theme).toBe(theme);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    const levels = screen.getAllByRole('heading').map((h) => Number(h.tagName[1]));
    expect(levels[0]).toBe(1);
    levels.forEach((l, i) => { if (i) expect(l - levels[i - 1]).toBeLessThanOrEqual(1); });
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(4);
    expect(screen.getByRole('heading', { level: 2, name: 'A chat that shows you the room.' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Start with the people you already talk to.' })).toBeInTheDocument();
  });

  it('Create account and Sign in links point to /register and /login everywhere they appear', async () => {
    signedOut();
    renderAt('/');
    await screen.findByRole('heading', { level: 1 });
    const create = screen.getAllByRole('link', { name: 'Create account' });
    const signIn = screen.getAllByRole('link', { name: 'Sign in' });
    expect(create).toHaveLength(3); // header, hero, closing
    expect(signIn).toHaveLength(3);
    create.forEach((a) => expect(a).toHaveAttribute('href', '/register'));
    signIn.forEach((a) => expect(a).toHaveAttribute('href', '/login'));
  });

  it('uses the exact copy, including the encryption footnote and the micro text', async () => {
    signedOut();
    renderAt('/');
    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByText('Username, email and password. That’s all it takes.')).toBeInTheDocument();
    expect(screen.getByText(/Pulse is not end-to-end encrypted\./)).toBeInTheDocument();
    expect(screen.getByText('© 2026 Pulse')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\bfree\b|\$\d|€\d|reviews?\b/i);
  });

  it('sample visuals are decorative: hidden from assistive tech and inert', async () => {
    signedOut();
    const { container } = renderAt('/');
    await screen.findByRole('heading', { level: 1 });
    const decor = container.querySelectorAll('[aria-hidden="true"][inert]');
    expect(decor.length).toBeGreaterThanOrEqual(6);
    expect(screen.queryByRole('switch')).toBeNull(); // the sample toggles are not exposed
    expect(screen.queryAllByRole('article')).toHaveLength(0); // sample activity cards are not exposed
  });

  it('makes no extra API calls: only the boot refresh', async () => {
    const f = signedOut();
    renderAt('/');
    await screen.findByRole('heading', { level: 1 });
    expect(f.calls.map((c) => c.key)).toEqual(['POST /auth/refresh']);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it('a signed-in visitor at / gets the app, not the landing page', async () => {
    routeFetch({ 'POST /auth/refresh': { data: { user: ME, accessToken: 'AT' } }, 'POST /auth/ws-ticket': { data: { ticket: 't', expiresInSec: 30 } }, 'GET /conversations': { data: [], meta: { hasMore: false } } });
    renderAt('/');
    expect(await screen.findByRole('heading', { level: 1, name: /Aarav/ })).toBeInTheDocument();
    expect(screen.queryByText('A chat that shows you the room.')).toBeNull();
  });

  it('a protected deep link still redirects to /login (landing is only for /)', async () => {
    signedOut();
    const { router } = renderAt('/focus');
    await screen.findByRole('heading', { level: 1, name: 'Sign in' });
    expect(router.state.location.pathname).toBe('/login');
  });

  describe('footer', () => {
    it('hides Contact when VITE_CONTACT_EMAIL is not set', async () => {
      vi.stubEnv('VITE_CONTACT_EMAIL', '');
      signedOut();
      renderAt('/');
      const footer = await screen.findByRole('navigation', { name: 'Footer' });
      expect(within(footer).queryByRole('link', { name: 'Contact' })).toBeNull();
      expect(within(footer).getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
      expect(within(footer).getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
    });

    it('shows Contact as a mailto link in a new tab when it is set', async () => {
      vi.stubEnv('VITE_CONTACT_EMAIL', 'hello@example.com');
      signedOut();
      renderAt('/');
      const a = within(await screen.findByRole('navigation', { name: 'Footer' })).getByRole('link', { name: 'Contact' });
      expect(a).toHaveAttribute('href', 'mailto:hello@example.com');
      expect(a).toHaveAttribute('target', '_blank');
      expect(a).toHaveAttribute('rel', expect.stringContaining('noopener'));
    });

    it('ignores a malformed value', () => {
      vi.stubEnv('VITE_CONTACT_EMAIL', 'javascript:alert(1)');
      expect(contactEmail()).toBe('');
      vi.stubEnv('VITE_CONTACT_EMAIL', ' a@b.co ');
      expect(contactEmail()).toBe('a@b.co');
    });
  });

  it.each(['/privacy', '/terms'])('%s is a public placeholder with no legal claims', async (path) => {
    signedOut();
    renderAt(path);
    const h1 = await screen.findByRole('heading', { level: 1 });
    expect(h1).toHaveTextContent(path === '/privacy' ? 'Privacy' : 'Terms');
    expect(screen.getByText(/full text is coming/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Pulse' })).toHaveAttribute('href', '/');
  });

  describe('motion and layout guards (structure only; real rendering is checked in a browser)', () => {
    it('every animated node on the page carries data-pulse, which the reduced-motion rule hides', async () => {
      signedOut();
      const { container } = renderAt('/');
      await screen.findByRole('heading', { level: 1 });
      const animated = [...container.querySelectorAll('[class*="animate-"]')];
      expect(animated.length).toBeGreaterThan(0);
      animated.forEach((el) => expect(el).toHaveAttribute('data-pulse'));
      const css = readFileSync(resolve(process.cwd(), 'src/styles/index.css'), 'utf8');
      const block = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
      expect(block).toMatch(/animation-duration:\s*0\.001ms/);
      expect(block).toMatch(/\[data-pulse\]::after\s*\{\s*display:\s*none/);
    });

    it('no element asks for a fixed width wider than a 360 px viewport without a max-width cap', async () => {
      signedOut();
      const { container } = renderAt('/');
      await screen.findByRole('heading', { level: 1 });
      const bad = [];
      container.querySelectorAll('[class]').forEach((el) => {
        const cls = String(el.getAttribute('class')).split(/\s+/);
        cls.filter((c) => /^(min-w|w)-\[(\d+)px\]$/.test(c) && Number(c.match(/\[(\d+)px\]/)[1]) > 340).forEach((c) => bad.push(c));
      });
      expect(bad).toEqual([]);
    });
  });
});

describe('scroll reveal', () => {
  it('hides below-the-fold blocks until they intersect, and never hides under reduced motion', async () => {
    const { Reveal } = await import('./Reveal.jsx');
    let cb; const observe = vi.fn(); const disconnect = vi.fn();
    vi.stubGlobal('IntersectionObserver', class { constructor(f) { cb = f; } observe = observe; disconnect = disconnect; });
    const mq = (reduce) => { window.matchMedia = (q) => ({ matches: reduce && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} }); };
    mq(false);
    const { getByText, unmount } = render(<Reveal>hello</Reveal>);
    const el = getByText('hello');
    expect(el).toHaveAttribute('data-reveal', 'hidden');
    const { act } = await import('@testing-library/react');
    act(() => cb([{ isIntersecting: true }]));
    expect(el).toHaveAttribute('data-reveal', 'shown');
    expect(disconnect).toHaveBeenCalled();
    unmount();
    mq(true);
    const r2 = render(<Reveal>calm</Reveal>);
    expect(r2.getByText('calm')).not.toHaveAttribute('data-reveal');
    vi.unstubAllGlobals();
  });
});
