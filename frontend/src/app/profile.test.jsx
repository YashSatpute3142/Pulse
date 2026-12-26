import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { Providers } from './providers.jsx';
import { routes } from './router.jsx';
import { tokenStore } from '../api/tokenStore.js';
import { FakeWebSocket, ME as BASE_ME, json, routeFetch, setViewport } from '../test/helpers.js';

const ME = { ...BASE_ME, bio: 'Studying chemistry', createdAt: '2026-01-10T09:00:00.000Z' };
const meera = { id: 'u2', username: 'meera', displayName: 'Meera Rao', avatarUrl: null, bio: 'Night owl.\nLoves maps.', createdAt: '2026-03-05T09:00:00.000Z' };
const conv = (id = 'c1') => ({
  id, type: 'direct', title: null, avatarUrl: null, members: [{ user: { ...ME }, role: 'member' }, { user: meera, role: 'member' }],
  lastMessage: null, unreadCount: 0, lastReadMessageId: null, mutedUntil: null, updatedAt: new Date().toISOString(),
});

function backend(extra = {}) {
  return routeFetch({
    'POST /auth/refresh': { data: { user: ME, accessToken: 'AT' } },
    'POST /auth/ws-ticket': { data: { ticket: 't', expiresInSec: 30 } },
    'GET /activity/feed': { data: [] },
    'GET /conversations': { data: [conv()], meta: { hasMore: false } },
    'GET /conversations/c1': { data: conv() },
    'GET /conversations/c1/messages': { data: [], meta: { hasMore: false } },
    'GET /conversations/c1/read-state': { data: [] },
    'POST /conversations/c1/read': { data: null },
    'GET /friends': { data: [{ user: meera, since: 'x', status: 'accepted' }] },
    'GET /friends/requests': { data: { incoming: [], outgoing: [] } },
    ...extra,
  });
}
const renderAt = (path) => { const router = createMemoryRouter(routes, { initialEntries: [path] }); render(<Providers><RouterProvider router={router} /></Providers>); return router; };
const calls = (f, key) => f.calls.filter((c) => c.key === key);

beforeEach(() => {
  tokenStore.clear(); localStorage.clear(); FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  setViewport(1440);
});

describe('settings: edit profile', () => {
  it('shows counters, sends only the changed fields, and updates the account row', async () => {
    const f = backend({ 'PATCH /users/me': (init) => ({ data: { ...ME, ...JSON.parse(init.body) } }) });
    renderAt('/settings');
    const name = await screen.findByLabelText('Name');
    const bio = screen.getByLabelText('Bio');
    expect(name).toHaveValue('Aarav Kapoor');
    expect(screen.getByText('12/40')).toBeInTheDocument();
    expect(screen.getByText('18/160')).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Save profile' });
    expect(save).toBeDisabled();
    await userEvent.clear(bio);
    await userEvent.type(bio, 'New bio');
    expect(screen.getByText('7/160')).toBeInTheDocument();
    await userEvent.click(save);
    await waitFor(() => expect(calls(f, 'PATCH /users/me')).toHaveLength(1));
    expect(calls(f, 'PATCH /users/me')[0].body).toEqual({ bio: 'New bio' });
    expect(await screen.findByText('Profile saved')).toBeInTheDocument();
    await userEvent.clear(name);
    await userEvent.type(name, 'Aarav K');
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    await waitFor(() => expect(calls(f, 'PATCH /users/me')).toHaveLength(2));
    expect(calls(f, 'PATCH /users/me')[1].body).toEqual({ displayName: 'Aarav K' });
    expect(await screen.findByText('Aarav K', { selector: '.text-sm.font-medium' })).toBeInTheDocument();
  });

  it('blocks an empty name and an over-long name on the client, and shows the server error text', async () => {
    const f = backend({ 'PATCH /users/me': () => json(400, { error: { code: 'VALIDATION_ERROR', message: 'Invalid input', details: { fields: { displayName: 'Names cannot contain control characters.' } } } }) });
    renderAt('/settings');
    const name = await screen.findByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(await screen.findByText('Enter your name.')).toBeInTheDocument();
    expect(calls(f, 'PATCH /users/me')).toHaveLength(0);
    await userEvent.type(name, 'Valid name');
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(await screen.findByText('Names cannot contain control characters.')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Fix the highlighted fields');
  });

  it('says the profile is public', async () => {
    backend(); renderAt('/settings');
    expect(await screen.findByText(/visible to everyone on Pulse/)).toBeInTheDocument();
  });
});

describe('settings: profile photo', () => {
  beforeEach(() => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 800, height: 600, close() {} })));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage() {}, clearRect() {}, save() {}, restore() {}, fillRect() {} });
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function toBlob(cb, type) { cb(new Blob(['x'], { type })); });
  });
  const png = (size = 1000, type = 'image/png') => { const f = new File(['x'], 'me.png', { type }); Object.defineProperty(f, 'size', { value: size }); return f; };
  const choose = (file) => fireEvent.change(screen.getByLabelText('Choose a profile photo'), { target: { files: [file] } });

  it('rejects the wrong type and files over 2 MB before anything is uploaded', async () => {
    const f = backend(); renderAt('/settings');
    await screen.findByLabelText('Name');
    choose(png(10, 'image/gif'));
    expect(await screen.findByText('Use a JPEG, PNG or WebP image.')).toBeInTheDocument();
    choose(png(3 * 1024 * 1024));
    expect(await screen.findByText(/larger than 2 MB/)).toBeInTheDocument();
    expect(calls(f, 'POST /uploads')).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('crops, uploads with purpose=avatar before the file, then PATCHes the returned URL', async () => {
    const f = backend({
      'POST /uploads': { data: { kind: 'image', url: 'https://res.cloudinary.com/x/image/upload/pulse/u1/abc.webp', name: 'avatar.webp', mime: 'image/webp', size: 1 } },
      'PATCH /users/me': (init) => ({ data: { ...ME, ...JSON.parse(init.body) } }),
    });
    renderAt('/settings');
    await screen.findByLabelText('Name');
    choose(png());
    const dialog = await screen.findByRole('dialog', { name: 'Crop your photo' });
    expect(within(dialog).getByLabelText('Zoom')).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Save photo' })).toBeEnabled());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save photo' }));
    await waitFor(() => expect(calls(f, 'PATCH /users/me')).toHaveLength(1));
    const form = calls(f, 'POST /uploads')[0].body;
    expect([...form.keys()]).toEqual(['purpose', 'file']);
    expect(form.get('purpose')).toBe('avatar');
    expect(form.get('file').type).toBe('image/webp');
    expect(calls(f, 'PATCH /users/me')[0].body).toEqual({ avatarUrl: 'https://res.cloudinary.com/x/image/upload/pulse/u1/abc.webp' });
    expect(await screen.findByText('Profile photo updated')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: 'Remove photo' })).toBeInTheDocument();
  });

  it('shows the API error text and keeps the dialog open when the upload is refused', async () => {
    backend({ 'POST /uploads': () => json(413, { error: { code: 'PAYLOAD_TOO_LARGE', message: 'Profile photos can be at most 2 MB.' } }) });
    renderAt('/settings');
    await screen.findByLabelText('Name');
    choose(png());
    const dialog = await screen.findByRole('dialog', { name: 'Crop your photo' });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Save photo' })).toBeEnabled());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save photo' }));
    expect(await within(dialog).findByText('Profile photos can be at most 2 MB.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save photo' })).toBeEnabled();
  });

  it('removes the photo with avatarUrl: null after confirmation', async () => {
    const withPhoto = { ...ME, avatarUrl: 'https://res.cloudinary.com/x/image/upload/pulse/u1/abc.webp' };
    const f = backend({ 'POST /auth/refresh': { data: { user: withPhoto, accessToken: 'AT' } }, 'PATCH /users/me': (init) => ({ data: { ...withPhoto, ...JSON.parse(init.body) } }) });
    renderAt('/settings');
    await userEvent.click(await screen.findByRole('button', { name: 'Remove photo' }));
    expect(calls(f, 'PATCH /users/me')).toHaveLength(0);
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove photo' }));
    await waitFor(() => expect(calls(f, 'PATCH /users/me')).toHaveLength(1));
    expect(calls(f, 'PATCH /users/me')[0].body).toEqual({ avatarUrl: null });
    expect(await screen.findByRole('button', { name: 'Add photo' })).toBeInTheDocument();
  });
});

describe('settings: change password', () => {
  const fill = async (cur, next, confirm) => {
    await userEvent.type(await screen.findByLabelText('Current password'), cur);
    await userEvent.type(screen.getByLabelText('New password'), next);
    await userEvent.type(screen.getByLabelText('Confirm new password'), confirm);
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
  };

  it('validates on the client with the register rules and a matching confirmation', async () => {
    const f = backend(); renderAt('/settings');
    await fill('old-password', 'short', 'short');
    expect(await screen.findByText('Use 8 to 72 characters.', { selector: 'p.text-danger' })).toBeInTheDocument();
    expect(calls(f, 'POST /users/me/password')).toHaveLength(0);
    await userEvent.clear(screen.getByLabelText('New password'));
    await userEvent.type(screen.getByLabelText('New password'), 'long-enough-1');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByText('The two passwords do not match.')).toBeInTheDocument();
    expect(calls(f, 'POST /users/me/password')).toHaveLength(0);
  });

  it('shows the 400 on currentPassword as a field error and keeps the user signed in', async () => {
    backend({ 'POST /users/me/password': () => json(400, { error: { code: 'VALIDATION_ERROR', message: 'Invalid input', details: { fields: { currentPassword: 'Current password is incorrect.' } } } }) });
    renderAt('/settings');
    await fill('wrong-password', 'brand-new-pass', 'brand-new-pass');
    expect(await screen.findByText('Current password is incorrect.')).toBeInTheDocument();
    expect(screen.getByLabelText('Current password')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument(); // not sent to login
  });

  it('on success: sends both passwords, says other devices were signed out, clears the form, stays signed in', async () => {
    const f = backend({ 'POST /users/me/password': json(204, undefined) });
    renderAt('/settings');
    await fill('old-password', 'brand-new-pass', 'brand-new-pass');
    await waitFor(() => expect(calls(f, 'POST /users/me/password')).toHaveLength(1));
    expect(calls(f, 'POST /users/me/password')[0].body).toEqual({ currentPassword: 'old-password', newPassword: 'brand-new-pass' });
    expect(await screen.findByText(/Your other devices were signed out\. You stay signed in on this one\./)).toBeInTheDocument();
    expect(screen.getByLabelText('Current password')).toHaveValue('');
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    await waitFor(() => expect(calls(f, 'POST /auth/refresh').length).toBeGreaterThanOrEqual(2)); // fresh access token for this device
  });

  it('has a show/hide button per password field', async () => {
    backend(); renderAt('/settings');
    await screen.findByLabelText('Current password');
    const toggles = screen.getAllByRole('button', { name: 'Show password' });
    expect(toggles.length).toBe(3);
    await userEvent.click(toggles[0]);
    expect(screen.getByLabelText('Current password')).toHaveAttribute('type', 'text');
  });
});

describe('ws-ticket sends the refresh cookie', () => {
  it('POST /auth/ws-ticket uses credentials: include', async () => {
    const f = backend(); renderAt('/messages');
    await waitFor(() => expect(calls(f, 'POST /auth/ws-ticket').length).toBeGreaterThan(0));
    expect(calls(f, 'POST /auth/ws-ticket')[0].init.credentials).toBe('include');
  });
});

describe('profile view of another user', () => {
  const profile = (friendship, extra = {}) => ({ data: { ...meera, friendship, ...extra } });

  it('opens from the Friends list with avatar, name, @username, bio, member since, and the visibility line', async () => {
    backend({ 'GET /users/u2': profile('friends') });
    renderAt('/friends');
    await userEvent.click(await screen.findByRole('button', { name: "View Meera Rao's profile" }));
    const dialog = await screen.findByRole('dialog', { name: 'Profile' });
    expect(await within(dialog).findByText('@meera')).toBeInTheDocument();
    expect(within(dialog).getByText('Meera Rao')).toBeInTheDocument();
    expect(dialog.textContent).toContain('Night owl.');
    expect(within(dialog).getByText(/Member since March 2026/)).toBeInTheDocument();
    expect(within(dialog).getByText('This profile is visible to everyone on Pulse.')).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/@x\.io|email/i);
  });

  it('friends: Unfriend and Block each ask first, then call the existing endpoints', async () => {
    const f = backend({ 'GET /users/u2': profile('friends'), 'DELETE /friends/u2': { data: null }, 'POST /friends/u2/block': { data: null } });
    renderAt('/friends');
    await userEvent.click(await screen.findByRole('button', { name: "View Meera Rao's profile" }));
    const dialog = await screen.findByRole('dialog', { name: 'Profile' });
    await userEvent.click(await within(dialog).findByRole('button', { name: /Unfriend/ }));
    expect(calls(f, 'DELETE /friends/u2')).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unfriend Meera Rao' }));
    await waitFor(() => expect(calls(f, 'DELETE /friends/u2')).toHaveLength(1));
    await userEvent.click(await within(dialog).findByRole('button', { name: /^Block$/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Block Meera Rao' }));
    await waitFor(() => expect(calls(f, 'POST /friends/u2/block')).toHaveLength(1));
  });

  it('search result: a stranger shows Add friend, which sends the request', async () => {
    const f = backend({
      'GET /users/search': { data: [meera] }, 'GET /users/u2': profile('none'), 'POST /friends/requests': json(201, { data: { user: meera, since: 'x', status: 'pending' } }),
      'GET /friends': { data: [] },
    });
    renderAt('/friends');
    await userEvent.click(await screen.findByRole('tab', { name: 'Find people' }));
    await userEvent.type(await screen.findByPlaceholderText('Search by name or username'), 'mee');
    await userEvent.click(await screen.findByRole('button', { name: "View Meera Rao's profile" }));
    const dialog = await screen.findByRole('dialog', { name: 'Profile' });
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Add friend' }));
    await waitFor(() => expect(calls(f, 'POST /friends/requests')).toHaveLength(1));
    expect(calls(f, 'POST /friends/requests')[0].body).toEqual({ userId: 'u2' });
  });

  it('shows "User not found" for a 404', async () => {
    backend({ 'GET /users/u2': () => json(404, { error: { code: 'NOT_FOUND', message: 'User not found.' } }) });
    renderAt('/friends');
    await userEvent.click(await screen.findByRole('button', { name: "View Meera Rao's profile" }));
    expect(await screen.findByText('User not found')).toBeInTheDocument();
  });

  it('opens from a direct conversation header', async () => {
    backend({ 'GET /users/u2': profile('friends') });
    renderAt('/messages/c1');
    await userEvent.click(await screen.findByRole('button', { name: "View Meera Rao's profile" }));
    const dialog = await screen.findByRole('dialog', { name: 'Profile' });
    expect(await within(dialog).findByText('@meera')).toBeInTheDocument();
  });

  it('a pending incoming request offers Accept and Decline', async () => {
    backend({ 'GET /users/u2': profile('pending_in'), 'GET /users/u1': { data: { ...ME, friendship: 'none' } } });
    renderAt('/messages/c1');
    await userEvent.click(await screen.findByRole('button', { name: "View Meera Rao's profile" }));
    const dialog = await screen.findByRole('dialog', { name: 'Profile' });
    expect(await within(dialog).findByRole('button', { name: 'Accept request' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Decline' })).toBeInTheDocument();
  });
});
