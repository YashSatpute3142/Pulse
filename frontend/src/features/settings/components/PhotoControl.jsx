import { useRef, useState } from 'react';
import { Avatar } from '../../../components/ui/Avatar.jsx';
import { Button } from '../../../components/ui/Button.jsx';
import { Modal } from '../../../components/ui/Modal.jsx';
import { useToast } from '../../../components/ui/Toast.jsx';
import { useAuth } from '../../auth/useAuth.js';
import { uploadsApi } from '../../../api/endpoints/extras.js';
import { usersApi } from '../../../api/endpoints/users.js';
import { AVATAR_ACCEPT } from '../../profile/constants.js';
import { checkAvatarFile } from '../../profile/validation.js';
import { CropModal } from './CropModal.jsx';

/** Profile photo: choose (jpeg/png/webp, 2 MB) -> crop -> upload purpose=avatar -> PATCH /users/me { avatarUrl }. Remove sets null. */
export function PhotoControl() {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const input = useRef(null);
  const uploaded = useRef(null); // { filename, url } kept so a failed PATCH can be retried without uploading again
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);

  const pick = (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const problem = checkAvatarFile(f);
    setError(problem);
    uploaded.current = null;
    if (!problem) setFile(f);
  };

  const save = async ({ blob, filename }) => {
    let url = uploaded.current?.blob === blob ? uploaded.current.url : null;
    if (!url) {
      const att = await uploadsApi.uploadAvatar(blob, filename); // throws ApiError with the server's text
      url = att.url;
      uploaded.current = { blob, url };
    }
    updateUser(await usersApi.updateProfile({ avatarUrl: url }));
    uploaded.current = null;
    setFile(null);
    toast.show('Profile photo updated');
  };

  const remove = async () => {
    setBusy(true);
    try {
      updateUser(await usersApi.updateProfile({ avatarUrl: null }));
      setRemoving(false);
      toast.show('Profile photo removed');
    } catch (e) { setRemoving(false); setError(e?.message || 'Could not remove the photo.'); } finally { setBusy(false); }
  };

  return (
    <div className="flex items-center gap-4">
      <Avatar name={user?.displayName} src={user?.avatarUrl} size={96} />
      <div className="flex min-w-0 flex-col items-start gap-2">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => input.current?.click()}>{user?.avatarUrl ? 'Change photo' : 'Add photo'}</Button>
          {user?.avatarUrl && <Button variant="ghost" size="sm" onClick={() => setRemoving(true)}>Remove photo</Button>}
        </div>
        <input ref={input} type="file" accept={AVATAR_ACCEPT} className="sr-only" tabIndex={-1} aria-label="Choose a profile photo" onChange={pick} />
        <p className="text-[13px] text-ink-muted">JPEG, PNG or WebP, up to 2 MB.</p>
        {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
      </div>
      <CropModal file={file} onClose={() => setFile(null)} onSave={save} />
      <Modal
        open={removing} onClose={() => !busy && setRemoving(false)} title="Remove your photo?"
        footer={(<><Button variant="ghost" onClick={() => setRemoving(false)} disabled={busy}>Cancel</Button><Button variant="danger" onClick={remove} loading={busy}>Remove photo</Button></>)}
      >
        <p className="text-sm text-ink-muted">Your initials will show instead.</p>
      </Modal>
    </div>
  );
}
