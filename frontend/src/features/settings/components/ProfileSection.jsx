import { useEffect, useRef, useState } from 'react';
import { Button } from '../../../components/ui/Button.jsx';
import { Input } from '../../../components/ui/Input.jsx';
import { Textarea } from '../../../components/ui/Textarea.jsx';
import { useToast } from '../../../components/ui/Toast.jsx';
import { useAuth } from '../../auth/useAuth.js';
import { ErrorSummary } from '../../auth/components/ErrorSummary.jsx';
import { useAuthForm } from '../../auth/hooks/useAuthForm.js';
import { usersApi } from '../../../api/endpoints/users.js';
import { BIO_MAX, NAME_MAX } from '../../profile/constants.js';
import { validateProfile } from '../../profile/validation.js';
import { PhotoControl } from './PhotoControl.jsx';

const Counter = ({ id, value, max }) => (
  <span id={id} className={value > max ? 'text-danger' : value >= max - 10 ? 'text-ink' : 'text-ink-muted'}>{value}/{max}</span>
);

export function ProfileSection() {
  const { user, updateUser } = useAuth();
  const toast = useToast();
  const [values, setValues] = useState({ displayName: user?.displayName || '', bio: user?.bio || '' });
  const summaryRef = useRef(null);
  const { fieldErrors, summary, loading, onSubmit } = useAuthForm({
    validate: validateProfile,
    submit: async (v) => {
      const body = {};
      if (v.displayName.trim() !== user.displayName) body.displayName = v.displayName.trim();
      if (v.bio !== (user.bio || '')) body.bio = v.bio;
      if (!Object.keys(body).length) return;
      updateUser(await usersApi.updateProfile(body));
      toast.show('Profile saved');
    },
  });
  useEffect(() => { if (summary) summaryRef.current?.focus(); }, [summary]);
  const set = (k) => (e) => setValues((s) => ({ ...s, [k]: e.target.value }));
  const dirty = values.displayName.trim() !== (user?.displayName || '') || values.bio !== (user?.bio || '');

  return (
    <section aria-labelledby="profile-h" className="flex flex-col gap-5">
      <h2 id="profile-h" className="font-mono text-xs uppercase tracking-wider text-ink-faint">Profile</h2>
      <PhotoControl />
      <form onSubmit={(e) => onSubmit(values, e)} noValidate className="flex flex-col gap-4">
        <ErrorSummary ref={summaryRef} message={summary} />
        <div className="flex flex-col gap-1.5">
          <Input label="Name" name="displayName" autoComplete="name" maxLength={NAME_MAX + 20} value={values.displayName} onChange={set('displayName')} error={fieldErrors.displayName} aria-describedby="name-count" />
          <div className="flex justify-end text-[12px]"><Counter id="name-count" value={values.displayName.length} max={NAME_MAX} /></div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Textarea label="Bio" name="bio" rows={3} value={values.bio} onChange={set('bio')} error={fieldErrors.bio} aria-describedby="bio-count" placeholder="A line about you (optional)" />
          <div className="flex justify-end text-[12px]"><Counter id="bio-count" value={values.bio.length} max={BIO_MAX} /></div>
        </div>
        <p className="text-[13px] text-ink-muted">Your name, photo, bio and username are visible to everyone on Pulse. Your email is not.</p>
        <div><Button type="submit" loading={loading} disabled={!dirty}>Save profile</Button></div>
      </form>
    </section>
  );
}
