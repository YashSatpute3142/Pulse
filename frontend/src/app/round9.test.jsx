import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { Providers } from './providers.jsx';
import { routes } from './router.jsx';
import { resetPageFocusForTests } from '../hooks/usePageFocus.js';
import { tokenStore } from '../api/tokenStore.js';
import { FakeWebSocket, ME, json, routeFetch, setViewport } from '../test/helpers.js';

const meera = { id: 'u2', username: 'meera', displayName: 'Meera Rao', avatarUrl: null };
const iso = (m = 0) => new Date(Date.now() + m * 60000).toISOString();
const room = (o = {}) => ({
  id: 'r1', title: 'Thesis sprint', hostId: 'u1', durationSec: 1500, status: 'completed', startedAt: iso(-30), endsAt: iso(-5),
  participants: [{ user: ME, joinedAt: iso(-29) }, { user: meera, joinedAt: iso(-28) }], invitedIds: [], ...o,
});
const msgs = [ // newest first, as the API sends them
  { id: 'm2', roomId: 'r1', senderId: null, kind: 'complete', text: 'Session complete', createdAt: iso(-5) },
  { id: 'm1', roomId: 'r1', senderId: 'u2', kind: 'text', text: 'good session everyone', createdAt: iso(-6) },
];

function backend(extra = {}) {
  return routeFetch({
    'POST /auth/refresh': { data: { user: ME, accessToken: 'AT' } },
    'POST /auth/ws-ticket': { data: { ticket: 't', expiresInSec: 30 } },
    'GET /activity/feed': { data: [] },
    'GET /conversations': { data: [], meta: { hasMore: false } },
    ...extra,
  });
}
const renderAt = (path) => { const router = createMemoryRouter(routes, { initialEntries: [path] }); render(<Providers><RouterProvider router={router} /></Providers>); return router; };
const socket = () => FakeWebSocket.instances.at(-1);
const sent = (type) => socket().sent.filter((f) => f.type === type);
async function openSocket() {
  await waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(0));
  act(() => socket().serverSend('READY', { userId: 'u1', serverNow: Date.now(), heartbeatSec: 30 }));
}
const ack = (type, data) => act(() => socket().serverSend('ACK', { replyTo: sent(type).at(-1).id, ok: true, data }));
const fail = (type, code, message) => act(() => socket().serverSend('ERROR', { replyTo: sent(type).at(-1).id, code, message }));

beforeEach(() => {
  tokenStore.clear(); localStorage.clear(); FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  setViewport(1440);
  resetPageFocusForTests();
});

describe('BUG-2: reloading a finished room', () => {
  async function reload(roomData, extra = {}) {
    const f = backend({ 'GET /focus-rooms/r1': { data: roomData }, 'GET /focus-rooms/r1/messages': { data: msgs, meta: { hasMore: false, nextCursor: null } }, ...extra });
    renderAt('/focus/r1');
    await openSocket();
    await waitFor(() => expect(sent('ROOM_JOIN')).toHaveLength(1));
    fail('ROOM_JOIN', 'CONFLICT', 'This room has ended.');
    return f;
  }

  it('loads a completed room read-only over HTTP: title, history oldest first, no composer', async () => {
    await reload(room());
    expect(await screen.findByRole('heading', { level: 1, name: 'Thesis sprint' })).toBeInTheDocument();
    expect(screen.queryByText('Could not open this room')).toBeNull();
    expect(screen.getByText('Session complete', { selector: '[role="status"]' })).toBeInTheDocument();
    const log = screen.getByRole('log', { name: 'Room messages' });
    const lines = within(log).getAllByRole('listitem').map((li) => li.textContent);
    expect(lines[0]).toContain('good session everyone');
    expect(lines.at(-1)).toContain('Session complete');
    expect(screen.queryByLabelText('Message the room')).toBeNull();
  });

  it('opens its canvas in read-only mode with the closed-room banner', async () => {
    await reload(room({ status: 'cancelled' }));
    await userEvent.click(await screen.findByRole('button', { name: /Canvas/ }));
    await waitFor(() => expect(sent('CANVAS_JOIN')).toHaveLength(1));
    ack('CANVAS_JOIN', { ownerType: 'room', ownerId: 'r1', strokes: [], seq: 0, epoch: 1 });
    const panel = await screen.findByRole('region', { name: /canvas/i });
    expect(within(panel).getByText('This room is closed. You can look, but not draw.')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Pen' })).toBeDisabled();
    expect(within(panel).queryByRole('button', { name: /Clear/ })).toBeNull();
  });

  it('still shows the room when the chat history is not readable (invited, never joined)', async () => {
    await reload(room(), { 'GET /focus-rooms/r1/messages': () => json(403, { error: { code: 'FORBIDDEN', message: 'Join the room to read its chat.' } }) });
    expect(await screen.findByRole('heading', { level: 1, name: 'Thesis sprint' })).toBeInTheDocument();
    expect(screen.getByText('No messages yet.')).toBeInTheDocument();
  });

  it('keeps the error when the room is not actually finished (for example a full room)', async () => {
    await reload(room({ status: 'running' }));
    expect(await screen.findByText('Could not open this room')).toBeInTheDocument();
    expect(screen.getByText('This room has ended.')).toBeInTheDocument();
  });

  it('keeps the error when the HTTP read is refused', async () => {
    await reload(room(), { 'GET /focus-rooms/r1': () => json(403, { error: { code: 'FORBIDDEN', message: 'You do not have access to this room.' } }) });
    expect(await screen.findByText('Could not open this room')).toBeInTheDocument();
  });
});

describe('BUG-4: the toolbar never covers the drawing surface', () => {
  it('sits in its own row: not positioned over the board, and the board is not inside it', async () => {
    backend({ 'GET /focus-rooms/r1': { data: room({ status: 'running' }) } });
    renderAt('/focus/r1');
    await openSocket();
    await waitFor(() => expect(sent('ROOM_JOIN')).toHaveLength(1));
    ack('ROOM_JOIN', { room: room({ status: 'running' }), messages: [], serverNow: Date.now() });
    await userEvent.click(await screen.findByRole('button', { name: /Canvas/ }));
    const toolbar = await screen.findByRole('toolbar', { name: 'Canvas tools' });
    const surface = screen.getByTestId('canvas-surface');
    expect(toolbar.contains(surface)).toBe(false);
    for (let el = toolbar; el && el.tagName !== 'SECTION'; el = el.parentElement) {
      expect(el.className).not.toMatch(/(^|\s)(absolute|fixed)(\s|$)|md:absolute/);
    }
    // toolbar's row and the board's row are siblings in the same column, so layout stacks them
    const rowOf = (n) => { let e = n; while (e && !/(^|\s)order-\d/.test(e.className)) e = e.parentElement; return e; };
    expect(rowOf(toolbar).parentElement).toBe(rowOf(surface).parentElement);
    expect(rowOf(toolbar)).not.toBe(rowOf(surface));
  });
});

describe('BUG-5: skip link is the first tab stop on the login page', () => {
  it('first Tab lands on "Skip to main content", then the form', async () => {
    routeFetch({ 'POST /auth/refresh': () => json(401, { error: { code: 'UNAUTHENTICATED', message: 'No session' } }) });
    renderAt('/login');
    await screen.findByRole('heading', { level: 1, name: 'Sign in' });
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).not.toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByLabelText(/email|username/i)).toHaveFocus();
  });
  it('in-app navigation still moves focus to the new h1', async () => {
    routeFetch({ 'POST /auth/refresh': () => json(401, { error: { code: 'UNAUTHENTICATED', message: 'No session' } }) });
    const router = renderAt('/login');
    await screen.findByRole('heading', { level: 1, name: 'Sign in' });
    await act(async () => { await router.navigate('/register'); });
    const h1 = await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(h1).toHaveFocus());
  });
});
