import { lazy, Suspense } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../features/auth/useAuth.js';
import { BootGate } from './BootGate.jsx';
import { Splash } from '../../components/common/Splash.jsx';

const LandingPage = lazy(() => import('../../features/landing/LandingPage.jsx'));

export function RequireAuth() {
  const { status, endedReason } = useAuth();
  const location = useLocation();
  // A fresh signed-out visitor at `/` sees the public landing page. If a session just ended (sign-out, expiry,
  // reuse) the visitor is sent to /login as before, so the "signed out / session expired" notices still show.
  const showLanding = status === 'unauthenticated' && location.pathname === '/' && !endedReason;
  return (
    <BootGate>
      {status === 'authenticated' ? <Outlet />
        : showLanding ? <Suspense fallback={<Splash />}><LandingPage /></Suspense>
        : <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />}
    </BootGate>
  );
}
