import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { Providers } from './providers.jsx';
import { routes } from './router.jsx';
import { tokenStore } from '../api/tokenStore.js';
import { FakeWebSocket, ME, routeFetch, setViewport } from '../test/helpers.js';

const meera = { id: 'u2', username: 'meera', displayName: 'Meera Rao', avatarUrl: null };
const iso = (m = 0) => new Date(Date.now() + m * 60000).toISOString();
const conv = (id, type, myRoleName) => ({
  id, type, title: type === 'group' ? 'Thesis crew' : null, avatarUrl: null,
  members: [{ user: { ...ME }, role: myRoleName }, { user: meera, role: type === 'group' ? 'owner' : 'member' }],
  lastMessage: null, unreadCount: 0, lastReadMessageId: null, mutedUntil: null, updatedAt: iso(),
});
const room = (o = {}) => ({
  id: 'r1', title: 'Thesis sprint', hostId: 'u1', durationSec: 1500, status: 'running', startedAt: iso(-1), endsAt: iso(20),
  participants: [{ user: meera, joinedAt: iso(-3) }, { user: ME, joinedAt: iso(-1) }], invitedIds: [], ...o,
});

function backend(c, extra = {}) {
  return routeFetch({
    'POST /auth/refresh': { data: { user: ME, accessToken: 'AT' } },
    'POST /auth/ws-ticket': { data: { ticket: 't', expiresInSec: 30 } },
    'GET /conversations': { data: [c], meta: { hasMore: false } },
    [`GET /conversations/${c.id}`]: { data: c },
    [`GET /conversations/${c.id}/messages`]: { data: [], meta: { hasMore: false } },
    [`GET /conversations/${c.id}/read-state`]: { data: [] },
    [`POST /conversations/${c.id}/read`]: { data: null },
    'GET /activity/feed': { data: [] },
    ...extra,
  });
}
const renderAt = (path) => { render(<Providers><RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} /></Providers>); };
const socket = () => FakeWebSocket.instances.at(-1);
const sent = (type) => socket().sent.filter((f) => f.type === type);
async function openSocket() {
  await waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(0));
  act(() => socket().serverSend('READY', { userId: 'u1', serverNow: Date.now(), heartbeatSec: 30 }));
}
const ack = (type, data) => act(() => socket().serverSend('ACK', { replyTo: sent(type).at(-1).id, ok: true, data }));

beforeEach(() => {
  tokenStore.clear(); localStorage.clear(); FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); // jsdom has no canvas
  setViewport(1440);
});

async function openConversationCanvas(c) {
  backend(c);
  renderAt(`/messages/${c.id}`);
  await openSocket();
  await userEvent.click(await screen.findByRole('button', { name: 'Open canvas' }));
  await waitFor(() => expect(sent('CANVAS_JOIN')).toHaveLength(1));
  expect(sent('CANVAS_JOIN')[0].payload).toEqual({ ownerType: 'conversation', ownerId: c.id });
  ack('CANVAS_JOIN', { ownerType: 'conversation', ownerId: c.id, strokes: [], seq: 0, epoch: 1 });
  return screen.findByRole('region', { name: /canvas/i });
}

describe('canvas panel in a conversation', () => {
  it('opens from the header icon, joins, shows the five tools and six inks, and leaves on close', async () => {
    const panel = await openConversationCanvas(conv('c1', 'direct', 'member'));
    const tools = within(panel).getByRole('group', { name: 'Tool' });
    expect(within(tools).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Pen', 'Eraser', 'Line', 'Rectangle', 'Ellipse']);
    expect(within(panel).getByRole('group', { name: 'Ink' }).querySelectorAll('button')).toHaveLength(6);
    expect(within(panel).getByRole('slider', { name: 'Brush size' })).toHaveAttribute('max', '32');
    await userEvent.click(within(panel).getByRole('button', { name: 'Close canvas' }));
    await waitFor(() => expect(sent('CANVAS_LEAVE')).toHaveLength(1));
    expect(sent('CANVAS_LEAVE')[0].payload).toEqual({ ownerType: 'conversation', ownerId: 'c1' });
  });

  it('direct chat: Clear asks for confirmation, then sends CANVAS_CLEAR', async () => {
    const panel = await openConversationCanvas(conv('c1', 'direct', 'member'));
    await userEvent.click(within(panel).getByRole('button', { name: /Clear/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Clear the canvas?' });
    expect(sent('CANVAS_CLEAR')).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep drawing' }));
    expect(sent('CANVAS_CLEAR')).toHaveLength(0);
    await userEvent.click(within(panel).getByRole('button', { name: /Clear/ }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Clear canvas' }));
    await waitFor(() => expect(sent('CANVAS_CLEAR')).toHaveLength(1));
    expect(sent('CANVAS_CLEAR')[0].payload).toEqual({ ownerType: 'conversation', ownerId: 'c1' });
  });

  it('group: a plain member sees no Clear button, an admin does', async () => {
    const panel = await openConversationCanvas(conv('c2', 'group', 'member'));
    expect(within(panel).queryByRole('button', { name: /Clear/ })).not.toBeInTheDocument();
  });
  it('group admin sees Clear', async () => {
    const panel = await openConversationCanvas(conv('c3', 'group', 'admin'));
    expect(within(panel).getByRole('button', { name: /Clear/ })).toBeInTheDocument();
  });

  it('shows a collaborator dot with their name only while they draw', async () => {
    const panel = await openConversationCanvas(conv('c1', 'direct', 'member'));
    const base = { ownerType: 'conversation', ownerId: 'c1', userId: 'u2', strokeId: 'strk0001', tool: 'pen', color: '#E2724A', size: 6 };
    act(() => socket().serverSend('CANVAS_UPDATED', { ...base, phase: 'start', points: [0.1, 0.1] }));
    act(() => socket().serverSend('CANVAS_UPDATED', { ...base, phase: 'move', points: [0.5, 0.5] }));
    expect(await within(panel).findByTestId('canvas-collaborator')).toHaveTextContent('Meera Rao');
    act(() => socket().serverSend('CANVAS_UPDATED', { ...base, phase: 'end', points: [] }));
    await waitFor(() => expect(within(panel).queryByTestId('canvas-collaborator')).not.toBeInTheDocument());
  });

  it('after a reconnect it sends CANVAS_JOIN again', async () => {
    await openConversationCanvas(conv('c1', 'direct', 'member'));
    act(() => socket().serverClose(1006));
    await waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(1), { timeout: 8000 });
    act(() => socket().serverSend('READY', { userId: 'u1', serverNow: Date.now(), heartbeatSec: 30 }));
    await waitFor(() => expect(sent('CANVAS_JOIN')).toHaveLength(1));
    expect(sent('CANVAS_JOIN')[0].payload).toEqual({ ownerType: 'conversation', ownerId: 'c1' });
  });
});

describe('canvas panel in a focus room', () => {
  async function openRoomCanvas(r) {
    routeFetch({
      'POST /auth/refresh': { data: { user: ME, accessToken: 'AT' } },
      'POST /auth/ws-ticket': { data: { ticket: 't', expiresInSec: 30 } },
      'GET /activity/feed': { data: [] },
      'GET /conversations': { data: [], meta: { hasMore: false } },
    });
    renderAt('/focus/r1');
    await openSocket();
    await waitFor(() => expect(sent('ROOM_JOIN')).toHaveLength(1));
    ack('ROOM_JOIN', { room: r, messages: [], serverNow: Date.now() });
    await userEvent.click(await screen.findByRole('button', { name: /Canvas/ }));
    await waitFor(() => expect(sent('CANVAS_JOIN')).toHaveLength(1));
    expect(sent('CANVAS_JOIN')[0].payload).toEqual({ ownerType: 'room', ownerId: 'r1' });
    ack('CANVAS_JOIN', { ownerType: 'room', ownerId: 'r1', strokes: [], seq: 0, epoch: 1 });
    return screen.findByRole('region', { name: /canvas/i });
  }
  it('host of a running room can draw and clear', async () => {
    const panel = await openRoomCanvas(room());
    expect(within(panel).getByRole('button', { name: 'Pen' })).toBeEnabled();
    expect(within(panel).getByRole('button', { name: /Clear/ })).toBeInTheDocument();
  });
  it('a non-host participant cannot clear', async () => {
    const panel = await openRoomCanvas(room({ hostId: 'u2' }));
    expect(within(panel).queryByRole('button', { name: /Clear/ })).not.toBeInTheDocument();
  });
  it('a completed room is read-only: tools disabled, no Clear', async () => {
    const panel = await openRoomCanvas(room({ status: 'completed' }));
    expect(within(panel).getByRole('button', { name: 'Pen' })).toBeDisabled();
    expect(within(panel).queryByRole('button', { name: /Clear/ })).not.toBeInTheDocument();
    expect(within(panel).getByText(/look, but not draw/)).toBeInTheDocument();
  });
});
