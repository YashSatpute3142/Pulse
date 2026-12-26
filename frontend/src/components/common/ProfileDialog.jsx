import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Ban, UserMinus, UserPlus } from 'lucide-react';
import { Avatar } from '../ui/Avatar.jsx';
import { Button } from '../ui/Button.jsx';
import { Modal } from '../ui/Modal.jsx';
import { Skeleton } from '../ui/Skeleton.jsx';
import { useToast } from '../ui/Toast.jsx';
import { useAuth } from '../../features/auth/useAuth.js';
import { useProfile } from '../../hooks/useProfile.js';
import { useFriendMutations } from '../../hooks/useFriends.js';
import { queryKeys } from '../../api/queryKeys.js';
import { ERROR_CODES } from '../../constants/errorCodes.js';

const memberSince = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
};

/**
 * Another person's public profile (API_CONTRACT 4.2a): avatar, name, @username, bio, member since, friendship state.
 * Visible to every signed-in user; never shows email or presence. 404 = "User not found".
 */
export function ProfileDialog({ userId, open, onClose }) {
  return (
    <Modal open={open && !!userId} onClose={onClose} title="Profile">
      <Body userId={userId} onClose={onClose} />
    </Modal>
  );
}

function Body({ userId, onClose }) {
  const { user: me } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useProfile(userId);
  const { sendRequest, accept, decline, remove, block } = useFriendMutations();
  const [confirm, setConfirm] = useState(null); // 'remove' | 'block'

  if (q.isPending) return <div aria-busy="true" className="flex flex-col items-center gap-3 py-4"><Skeleton className="size-24 !rounded-full" /><Skeleton className="h-5 w-40" /><Skeleton className="h-4 w-56" /></div>;
  if (q.isError) {
    const gone = q.error?.status === 404 || q.error?.code === ERROR_CODES.NOT_FOUND;
    return (
      <div role={gone ? 'status' : 'alert'} className="flex flex-col items-center gap-3 py-6 text-center">
        <p className="text-[15px] font-semibold text-ink">{gone ? 'User not found' : 'Could not load this profile'}</p>
        {!gone && <><p className="text-sm text-ink-muted">{q.error?.message}</p><Button variant="secondary" onClick={() => q.refetch()}>Retry</Button></>}
      </div>
    );
  }

  const p = q.data;
  const isMe = p.id === me?.id;
  const done = { onSuccess: () => { qc.invalidateQueries({ queryKey: queryKeys.users.profile(p.id) }); setConfirm(null); }, onError: (e) => { setConfirm(null); toast.error(e.message); } };
  const since = memberSince(p.createdAt);
  const busy = sendRequest.isPending || accept.isPending || decline.isPending || remove.isPending || block.isPending;

  let actions;
  if (isMe) {
    actions = <Link to="/settings" onClick={onClose} className="text-sm font-medium text-accent-text underline-offset-2 hover:underline">This is you. Edit your profile</Link>;
  } else if (confirm) {
    const isBlock = confirm === 'block';
    actions = (
      <div role="group" aria-label={isBlock ? `Block ${p.displayName}` : `Unfriend ${p.displayName}`} className="flex w-full flex-col gap-3">
        <p className="text-sm text-ink-muted">{isBlock ? 'They will no longer be able to find or message you.' : 'You will stop seeing each other’s activity. You can send a new request later.'}</p>
        <div className="flex justify-center gap-2">
          <Button variant="ghost" onClick={() => setConfirm(null)} disabled={busy}>Cancel</Button>
          <Button variant="danger" loading={busy} onClick={() => (isBlock ? block : remove).mutate(p.id, done)}>{isBlock ? `Block ${p.displayName}` : `Unfriend ${p.displayName}`}</Button>
        </div>
      </div>
    );
  } else if (p.friendship === 'blocked') {
    actions = <p className="text-sm text-ink-muted">You blocked this person.</p>;
  } else {
    actions = (
      <div className="flex flex-wrap items-center justify-center gap-2">
        {p.friendship === 'none' && <Button onClick={() => sendRequest.mutate(p.id, done)} loading={sendRequest.isPending}><UserPlus size={16} strokeWidth={1.5} aria-hidden="true" />Add friend</Button>}
        {p.friendship === 'pending_out' && <><span className="text-sm text-ink-muted">Request sent</span><Button variant="ghost" onClick={() => decline.mutate(p.id, done)} loading={decline.isPending}>Cancel request</Button></>}
        {p.friendship === 'pending_in' && <><Button onClick={() => accept.mutate(p.id, done)} loading={accept.isPending}>Accept request</Button><Button variant="ghost" onClick={() => decline.mutate(p.id, done)} loading={decline.isPending}>Decline</Button></>}
        {p.friendship === 'friends' && <><span className="text-sm text-ink-muted">Friends</span><Button variant="secondary" onClick={() => setConfirm('remove')}><UserMinus size={16} strokeWidth={1.5} aria-hidden="true" />Unfriend</Button></>}
        <Button variant="danger" onClick={() => setConfirm('block')}><Ban size={16} strokeWidth={1.5} aria-hidden="true" />Block</Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <Avatar name={p.displayName} src={p.avatarUrl} size={96} decorative={false} />
      <div className="min-w-0 max-w-full">
        <p className="break-words text-lg font-semibold text-ink">{p.displayName}</p>
        <p className="font-mono text-[13px] text-ink-muted">@{p.username}</p>
      </div>
      <p className="max-w-[40ch] whitespace-pre-wrap break-words text-sm text-ink">{p.bio || <span className="text-ink-muted">No bio yet.</span>}</p>
      {since && <p className="font-mono text-xs text-ink-muted">Member since {since}</p>}
      <div className="flex w-full justify-center pt-1">{actions}</div>
      <p className="text-[13px] text-ink-muted">This profile is visible to everyone on Pulse.</p>
    </div>
  );
}
