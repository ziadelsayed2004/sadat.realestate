import { SeekerNotifications, SeekerOverview, SeekerProfile, SeekerRequests, SeekerSaved, SeekerViewings } from '../seeker/index.ts';
import { NotFoundPage } from '../routing/index.ts';
import type { DashboardPageProps } from './app.tsx';

export default function SeekerDashboard({ url, locale, copy, session, authClient }: DashboardPageProps) {
  const routeUrl = new URL(url, 'http://sadat.local');
  const pathname = routeUrl.pathname.replace(/\/+$/u, '') || '/';
  const isSeekerOverview = pathname === '/seeker';
  const isSeekerRequests = pathname === '/seeker/requests';
  const seekerRequestDetailMatch = pathname.match(/^\/seeker\/requests\/([a-f0-9]{24})$/u);
  const isSeekerRequestDetails = seekerRequestDetailMatch !== null;
  const isSeekerViewings = pathname === '/seeker/viewings';
  const isSeekerSaved = pathname === '/seeker/saved';
  const isSeekerNotifications = pathname === '/seeker/notifications';
  const isSeekerProfile = pathname === '/seeker/profile';
  const isSeekerSettings = pathname === '/seeker/settings';
  const seekerProfileQueryTab = routeUrl.searchParams.get('tab');
  const seekerProfileTab = seekerProfileQueryTab === 'personal' || seekerProfileQueryTab === 'profile' ? 'profile' : 'preferences';

  return isSeekerOverview ? (
    <SeekerOverview locale={locale} session={session} authClient={authClient} />
  ) : isSeekerRequests || isSeekerRequestDetails ? (
    <SeekerRequests locale={locale} session={session} authClient={authClient} requestId={seekerRequestDetailMatch?.[1]} />
  ) : isSeekerViewings ? (
    <SeekerViewings locale={locale} session={session} authClient={authClient} />
  ) : isSeekerSaved ? (
    <SeekerSaved locale={locale} session={session} authClient={authClient} />
  ) : isSeekerNotifications ? (
    <SeekerNotifications locale={locale} session={session} authClient={authClient} />
  ) : isSeekerProfile ? (
    <SeekerProfile locale={locale} session={session} authClient={authClient} tab={seekerProfileTab} />
  ) : isSeekerSettings ? (
    <SeekerProfile locale={locale} session={session} authClient={authClient} tab="settings" />
  ) : <NotFoundPage copy={copy} url={url} />;
}
