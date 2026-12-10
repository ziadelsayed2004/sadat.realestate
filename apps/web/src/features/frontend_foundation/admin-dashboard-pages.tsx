import { AdminFeatured } from '../admin_featured/views.tsx';
import { AdminNotificationsAudit, AdminOverview } from '../admin/index.ts';
import { AdminAccountReports, AdminAccounts } from '../admin_accounts/index.ts';
import { AdminMasterData } from '../admin_master_data/index.ts';
import { AdminProjects } from '../admin_projects/index.ts';
import { AdminProperties } from '../admin_properties/index.ts';
import { AdminRequests } from '../admin_requests/index.ts';
import { AdminCmsContent, AdminContent } from '../admin_content/index.ts';
import { AdminCommunity } from '../admin_community/index.ts';
import { AdminAds } from '../admin_ads/index.ts';
import { AdminCommissions } from '../admin_commissions/index.ts';
import { AdminHome } from '../admin_home/index.ts';
import { AdminSettings } from '../admin_settings/index.ts';
import { AdminRbac } from '../admin_rbac/index.ts';
import { NotFoundPage } from '../routing/index.ts';
import type { DashboardPageProps } from './app.tsx';

export default function AdminDashboard({ url, locale, copy, session, authClient }: DashboardPageProps) {
  const routeUrl = new URL(url, 'http://sadat.local');
  const pathname = routeUrl.pathname.replace(/\/+$/u, '') || '/';
  const isAdminOverview = (pathname === '/admin' || pathname === '/admin/overview');
  const isAdminUsers = pathname === '/admin/users';
  const isAdminSeekers = pathname === '/admin/property-seekers';
  const isAdminProviders = pathname === '/admin/providers';
  const isAdminVerification = pathname === '/admin/verification';
  const isAdminContent = ['/admin/articles', '/admin/article-categories', '/admin/content', '/admin/content/articles'].includes(pathname);
  const isAdminCmsContent = ['/admin/content/about', '/admin/content/team', '/admin/content/population-counter'].includes(pathname);
  const isAdminCommunity = pathname === '/admin/community';
  const isAdminCommunityComments = pathname === '/admin/community/comments';
  const isAdminCommunityModeration = pathname === '/admin/community/moderation';
  const isAdminAccountReports = pathname === '/admin/account-reports';
  const isAdminAccountRestrictions = pathname === '/admin/account-restrictions';
  const isAdminPropertyCategories = pathname === '/admin/property-categories';
  const isAdminLocations = pathname === '/admin/locations';
  const isAdminFeatures = pathname === '/admin/features';
  const isAdminProjects = pathname === '/admin/projects';
  const isAdminProjectReview = pathname === '/admin/projects/review';
  const isAdminProperties = pathname === '/admin/properties';
  const isAdminPropertyReview = pathname === '/admin/properties/review';
  const isAdminPropertyDuplicates = pathname === '/admin/properties/possible-duplicates';
  const isAdminPropertyReports = pathname === '/admin/property-reports';
  const isAdminRequests = ['/admin/requests', '/admin/customer-requests', '/admin/overdue-requests', '/admin/contact-requests', '/admin/viewing-requests', '/admin/search-requests', '/admin/request-issues'].includes(pathname);
  const isAdminAds = (pathname === '/admin/advertising' || pathname.startsWith('/admin/ads'));
  const isAdminCommissions = (pathname === '/admin/commissions' || pathname.startsWith('/admin/commissions/'));
  const isAdminHome = ['/admin/banners', '/admin/banners/new', '/admin/content/tips', '/admin/content/homepage'].includes(pathname);
  const isAdminSettings = ['/admin/settings', '/admin/settings/platform', '/admin/settings/contact', '/admin/settings/social', '/admin/settings/properties', '/admin/settings/requests', '/admin/settings/advertising', '/admin/settings/seo', '/admin/settings/privacy-security', '/admin/settings/display'].includes(pathname);
  const isAdminNotifications = pathname === '/admin/notifications';
  const adminAuditDetailMatch = pathname.match(/^\/admin\/audit-logs\/([a-f0-9]{24})$/u);
  const isAdminAudit = (pathname === '/admin/audit-logs' || adminAuditDetailMatch !== null);
  const isAdminRbacUsers = (pathname === '/admin/admin-users' || pathname === '/admin/admin-users/new' || /^\/admin\/admin-users\/[a-f0-9]{24}$/u.test(pathname));
  const isAdminRbacRoles = (pathname === '/admin/roles' || /^\/admin\/roles\/[a-f0-9]{24}$/u.test(pathname));
  const isAdminRbac = isAdminRbacUsers || isAdminRbacRoles;
  const adminUserDetailMatch = pathname.match(/^\/admin\/users\/([a-f0-9]{24})$/u);
  const adminProviderDetailMatch = pathname.match(/^\/admin\/providers\/([a-f0-9]{24})$/u);
  const isAdminUserDetail = adminUserDetailMatch !== null;
  const isAdminProviderDetail = adminProviderDetailMatch !== null;

  return isAdminOverview ? (
    <AdminOverview locale={locale} session={session} authClient={authClient} />
  ) : isAdminAccountReports ? (
    <AdminAccountReports locale={locale} session={session} authClient={authClient} view="reports" reportId={routeUrl.searchParams.get('reportId') ?? undefined} />
  ) : isAdminAccountRestrictions ? (
    <AdminAccountReports locale={locale} session={session} authClient={authClient} view="restrictions" accountId={routeUrl.searchParams.get('accountId') ?? undefined} />
  ) : isAdminPropertyCategories || isAdminLocations || isAdminFeatures ? (
    <AdminMasterData locale={locale} session={session} authClient={authClient} />
  ) : isAdminProjects || isAdminProjectReview ? (
    <AdminProjects locale={locale} session={session} authClient={authClient} />
  ) : isAdminAds && pathname === '/admin/ads/featured' ? (
    <AdminFeatured locale={locale} session={session} authClient={authClient} url={url} />
  ) : isAdminAds ? (
    <AdminAds locale={locale} session={session} authClient={authClient} url={url} />
  ) : isAdminHome ? (
    <AdminHome key={pathname} locale={locale} session={session} authClient={authClient} url={url} />
  ) : isAdminSettings ? (
    <AdminSettings key={pathname} path={pathname} locale={locale} session={session} authClient={authClient} />
  ) : isAdminNotifications || isAdminAudit ? (
    <AdminNotificationsAudit key={pathname} url={url} locale={locale} session={session} authClient={authClient} />
  ) : isAdminRbac ? (
    <AdminRbac key={pathname} url={url} locale={locale} session={session} authClient={authClient} />
  ) : isAdminCommissions ? (
    <AdminCommissions locale={locale} session={session} authClient={authClient} url={url} />
  ) : isAdminRequests ? (
    <AdminRequests locale={locale} session={session} authClient={authClient} />
  ) : isAdminProperties ? (
    <AdminProperties locale={locale} session={session} authClient={authClient} url={url} view="list" />
  ) : isAdminPropertyReview ? (
    <AdminProperties locale={locale} session={session} authClient={authClient} url={url} view="review" />
  ) : isAdminPropertyDuplicates ? (
    <AdminProperties locale={locale} session={session} authClient={authClient} url={url} view="duplicates" />
  ) : isAdminPropertyReports ? (
    <AdminProperties locale={locale} session={session} authClient={authClient} url={url} view="reports" />
  ) : isAdminUsers || isAdminUserDetail ? (
    <AdminAccounts locale={locale} session={session} authClient={authClient} view="users" detailId={adminUserDetailMatch?.[1]} />
  ) : isAdminSeekers ? (
    <AdminAccounts locale={locale} session={session} authClient={authClient} view="seekers" />
  ) : isAdminProviders || isAdminProviderDetail ? (
    <AdminAccounts locale={locale} session={session} authClient={authClient} view="providers" detailId={adminProviderDetailMatch?.[1]} />
  ) : isAdminVerification ? (
    <AdminAccounts locale={locale} session={session} authClient={authClient} view="verification" />
  ) : isAdminContent ? (
    <AdminContent locale={locale} session={session} authClient={authClient} />
  ) : isAdminCmsContent ? (
    <AdminCmsContent key={pathname} path={pathname} locale={locale} session={session} authClient={authClient} />
  ) : isAdminCommunity || isAdminCommunityComments || isAdminCommunityModeration ? (
    <AdminCommunity locale={locale} session={session} authClient={authClient} />
  ) : <NotFoundPage copy={copy} url={url} />;
}
