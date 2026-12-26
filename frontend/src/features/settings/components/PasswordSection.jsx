import { useEffect, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '../../../components/ui/Button.jsx';
import { useAuth } from '../../auth/useAuth.js';
import { ErrorSummary } from '../../auth/components/ErrorSummary.jsx';
import { PasswordInput } from '../../auth/components/PasswordInput.jsx';
import { useAuthForm } from '../../auth/hooks/useAuthForm.js';
import { usersApi } from '../../../api/endpoints/users.js';
import { refreshSession } from '../../../api/refresh.js';
import { validatePasswordChange } from '../../profile/validation.js';

const EMPTY = { currentPassword: '', newPassword: '', confirmPassword: '' };

/** POST /users/me/password. Other devices are signed out by the server; this device stays signed in. */
export function PasswordSection() {
  const { user } = useAuth();
  const [values, setValues] = useState(EMPTY);
  const [done, setDone] = useState(false);
  const summaryRef = useRef(null);
  const { fieldErrors, summary, loading, onSubmit } = useAuthForm({
    validate: (v) => validatePasswordChange(v, user),
    submit: async (v) => {
      setDone(false);
      await usersApi.changePassword({ currentPassword: v.currentPassword, newPassword: v.newPassword });
      setValues(EMPTY);
      setDone(true);
      // The server bumped tokenVersion, so the access token in memory is dead. Replace it now from this device's own
      // (still valid) refresh cookie instead of waiting for the next request to fail. Best effort.
      try { await refreshSession(); } catch { /* the next request retries the refresh */ }
    },
  });
  useEffect(() => { if (summary) summaryRef.current?.focus(); }, [summary]);
  const set = (k) => (e) => { setDone(false); setValues((s) => ({ ...s, [k]: e.target.value })); };

  return (
    <section aria-labelledby="password-h" className="flex flex-col gap-4">
      <h2 id="password-h" className="font-mono text-xs uppercase tracking-wider text-ink-faint">Password</h2>
      <form onSubmit={(e) => onSubmit(values, e)} noValidate className="flex flex-col gap-4">
        <ErrorSummary ref={summaryRef} message={summary} />
        {done && (
          <p role="status" className="flex items-start gap-2 rounded-md border border-live px-3 py-2 text-sm text-ink">
            <CheckCircle2 size={18} strokeWidth={1.5} aria-hidden="true" className="mt-0.5 shrink-0 text-live" />
            <span>Password changed. Your other devices were signed out. You stay signed in on this one.</span>
          </p>
        )}
        {/* Lets password managers attach the new password to the right account. */}
        <input type="text" name="username" autoComplete="username" value={user?.username || ''} readOnly hidden />
        <PasswordInput label="Current password" name="currentPassword" autoComplete="current-password" value={values.currentPassword} onChange={set('currentPassword')} error={fieldErrors.currentPassword} />
        <PasswordInput label="New password" name="newPassword" autoComplete="new-password" helper="8 to 72 characters." value={values.newPassword} onChange={set('newPassword')} error={fieldErrors.newPassword} />
        <PasswordInput label="Confirm new password" name="confirmPassword" autoComplete="new-password" value={values.confirmPassword} onChange={set('confirmPassword')} error={fieldErrors.confirmPassword} />
        <p className="text-[13px] text-ink-muted">Changing your password signs you out everywhere else.</p>
        <div><Button type="submit" loading={loading}>Change password</Button></div>
      </form>
    </section>
  );
}
