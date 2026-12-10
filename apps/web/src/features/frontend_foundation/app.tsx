import { PublicPriceDisplay } from '../public/price-display.tsx';
import { authCompletionHref } from '../auth/redirect.ts';
import { lazy, Suspense, useEffect, useState } from 'react';
import type { ArticleListQuery, ArticlePublic, ArticlePublicListData, CmsPublicContentListData, CommunityPublicPostListData, PublicHomepageData, PublicOrganizationDirectoryQuery, PublicOrganizationListData, PublicOrganizationProfile, PublicPropertyComparisonData, PublicPropertyDetails, PublicPropertyListData, PublicPropertySearchQuery, SupportedLocale } from '@sadat-real-estate/contracts';
import { resolveRoute } from '../../routes/route-table.js';
import { PublicCommunity, type CommunityAuthClient } from '../community/index.ts';
import { defaultPublicArticleListLoader, PublicAbout, PublicArticleDetails, PublicArticles, PublicTeam } from '../content/index.ts';
import { AuthPage, type AuthFlowClient } from '../auth/pages.tsx';
import { PublicAuthRoleContext, PublicDeveloperProfile, PublicDevelopers, PublicHomepage, PublicPropertyComparison, PublicPropertyDetails as PublicPropertyDetailsPage, PublicPropertyListing, type PublicDeveloperProfileInitialState, type PublicPropertyComparisonInitialState, type PublicPropertyDetailsInitialState } from '../public/index.ts';
import type { AuthSnapshot } from '../auth/index.ts';
import {
  ANONYMOUS_ROUTE_SESSION,
  AuthenticationRequiredPage,
  ForbiddenPage,
  NotFoundPage,
  RouteErrorBoundary,
  RouteShell,
  guardRoute,
  type RouteSession
} from '../routing/index.ts';
import { type DesignAssetCatalog } from '../design_system/index.ts';
import { getFoundationCopy, type FoundationCopy } from './locale.js';
import { SessionLoading } from './session-loading.tsx';
import './styles.css';
import './interactions.css';

const AdminUserGuide = lazy(() => import('../admin_user_guide/views.tsx'));
const AdminDashboard = lazy(() => import('./admin-dashboard-pages.tsx'));
const ProviderDashboard = lazy(() => import('./provider-dashboard-pages.tsx'));
const SeekerDashboard = lazy(() => import('./seeker-dashboard-pages.tsx'));

export interface DashboardPageProps {
  readonly url: string;
  readonly locale: SupportedLocale;
  readonly copy: FoundationCopy;
  readonly session: RouteSession;
  readonly authClient: CommunityAuthClient | undefined;
  readonly authSnapshot: AuthSnapshot | undefined;
}

export interface AppProps {
  readonly priceRounding?: boolean | undefined;
  readonly url: string;
  readonly locale: SupportedLocale;
  readonly onLocaleChange?: ((locale: SupportedLocale) => void) | undefined;
  readonly assets?: DesignAssetCatalog;
  readonly session?: RouteSession;
  readonly authClient?: CommunityAuthClient | undefined;
  readonly homepageData?: PublicHomepageData | undefined;
  readonly homepageInitialState?: 'loading' | 'retry' | undefined;
  readonly propertyListData?: PublicPropertyListData | undefined;
  readonly propertyListQuery?: PublicPropertySearchQuery | undefined;
  readonly propertyListInitialState?: 'loading' | 'retry' | undefined;
  readonly propertyDetailsData?: PublicPropertyDetails | undefined;
  readonly propertyDetailsInitialState?: PublicPropertyDetailsInitialState | undefined;
  readonly propertyComparisonData?: PublicPropertyComparisonData | undefined;
  readonly propertyComparisonInitialState?: PublicPropertyComparisonInitialState | undefined;
  readonly developerListData?: PublicOrganizationListData | undefined;
  readonly developerListQuery?: PublicOrganizationDirectoryQuery | undefined;
  readonly developerListInitialState?: 'loading' | 'retry' | undefined;
  readonly developerProfileData?: PublicOrganizationProfile | undefined;
  readonly developerProfileInitialState?: PublicDeveloperProfileInitialState | undefined;
  readonly articleListData?: ArticlePublicListData | undefined;
  readonly articleListQuery?: ArticleListQuery | undefined;
  readonly articleListInitialState?: 'loading' | 'retry' | undefined;
  readonly articleDetailsData?: ArticlePublic | undefined;
  readonly articleDetailsInitialState?: 'loading' | 'retry' | 'not_found' | undefined;
  readonly relatedArticles?: ArticlePublicListData | undefined;
  readonly communityData?: CommunityPublicPostListData | undefined;
  readonly communityInitialState?: 'loading' | 'retry' | undefined;
  readonly aboutData?: CmsPublicContentListData | undefined;
  readonly aboutInitialState?: 'loading' | 'retry' | undefined;
  readonly teamData?: CmsPublicContentListData | undefined;
  readonly teamInitialState?: 'loading' | 'retry' | undefined;
}

export function App({
  url,
  locale,
  onLocaleChange,
  assets,
  session = ANONYMOUS_ROUTE_SESSION,
  authClient,
  priceRounding,
  homepageData,
  homepageInitialState = 'loading',
  propertyListData,
  propertyListQuery,
  propertyListInitialState = 'loading',
  propertyDetailsData,
  propertyDetailsInitialState = 'loading',
  propertyComparisonData,
  propertyComparisonInitialState = 'loading',
  developerListData,
  developerListQuery,
  developerListInitialState = 'loading',
  developerProfileData,
  developerProfileInitialState = 'loading',
  articleListData,
  articleListQuery,
  articleListInitialState = 'loading',
  articleDetailsData,
  articleDetailsInitialState,
  relatedArticles,
  communityData,
  communityInitialState = 'loading',
  aboutData,
  aboutInitialState = 'loading',
  teamData,
  teamInitialState = 'loading'
}: AppProps) {
  const route = resolveRoute(url);
  const copy = getFoundationCopy(locale);
  const protectedRoute = route.kind === 'matched' && route.requiresAuthentication;
  const [authSnapshot, setAuthSnapshot] = useState<AuthSnapshot | undefined>(() => authClient?.getSnapshot());
  const [authResolutionComplete, setAuthResolutionComplete] = useState(() => !protectedRoute || session.status === 'authenticated');
  useEffect(() => {
    if (authClient === undefined) {
      setAuthResolutionComplete(true);
      return undefined;
    }
    const updateSnapshot = (snapshot: AuthSnapshot) => {
      setAuthSnapshot(snapshot);
      if (snapshot.status !== 'refreshing') setAuthResolutionComplete(true);
    };
    const initialSnapshot = authClient.getSnapshot();
    updateSnapshot(initialSnapshot);
    const unsubscribe = authClient.subscribe(updateSnapshot);
    if (initialSnapshot.status === 'anonymous') {
      // Public and authentication routes should not probe an absent session.
      // A successful login/refresh persists an authenticated hint, so session
      // aware public navigation still refreshes without producing a guest 401.
      const shouldRefresh = protectedRoute || authClient.hasSessionHint?.() === true;
      if (shouldRefresh) {
        setAuthResolutionComplete(false);
        void authClient.refresh().then(updateSnapshot, () => setAuthResolutionComplete(true));
      } else {
        setAuthResolutionComplete(true);
      }
    }
    return unsubscribe;
  }, [authClient, protectedRoute]);
  const liveSession: RouteSession = authSnapshot?.status === 'authenticated' && authSnapshot.user !== undefined && (authSnapshot.user.roleType === 'seeker' || authSnapshot.user.roleType === 'provider' || authSnapshot.user.roleType === 'admin')
    ? { status: 'authenticated', role: authSnapshot.user.roleType }
    : ANONYMOUS_ROUTE_SESSION;
  const effectiveSession = session.status === 'authenticated' ? session : liveSession;
  const authFlowClient = authClient !== undefined && 'loginAdmin' in authClient
    ? authClient as CommunityAuthClient & AuthFlowClient
    : undefined;
  const guard = guardRoute(route, effectiveSession);
  const isPublicHomepage = route.kind === 'matched' && route.id === 'public-home';
  const isPublicPropertyListing = route.kind === 'matched' && route.id === 'public-properties';
  const isPublicPropertyDetails = route.kind === 'matched' && route.id === 'public-property-details';
  const isPublicPropertyComparison = route.kind === 'matched' && route.id === 'public-compare';
  const isPublicDevelopers = route.kind === 'matched' && route.id === 'public-developers';
  const isPublicDeveloperProfile = route.kind === 'matched' && (route.id === 'public-developer-profile' || route.id === 'public-project-details');
  const isPublicArticles = route.kind === 'matched' && route.id === 'public-articles';
  const isPublicArticleDetails = route.kind === 'matched' && route.id === 'public-article-details';
  const isPublicCommunity = route.kind === 'matched' && route.id === 'public-community';
  const isPublicAbout = route.kind === 'matched' && route.id === 'public-about';
  const isPublicTeam = route.kind === 'matched' && route.id === 'public-team';
  const isAuthRoute = route.kind === 'matched' && (route.id === 'auth' || route.id === 'provider-application');
  const seekerUrl = new URL(url, 'http://sadat.local');
  const seekerPathname = seekerUrl.pathname.replace(/\/+$/u, '') || '/';
  const isAdminUserGuide = ['/admin/user-guide', '/seeker/user-guide', '/provider/user-guide'].includes(seekerPathname);
  const providerAdvertisingId = seekerPathname.match(/^\/provider\/ads\/([a-f0-9]{24})$/u)?.[1];
  const Dashboard = route.surface === 'admin' ? AdminDashboard : route.surface === 'provider' ? ProviderDashboard : route.surface === 'seeker' ? SeekerDashboard : undefined;

  const content = guard.allowed ? (
    isPublicHomepage ? (
      <PublicHomepage locale={locale} authenticatedRole={effectiveSession.status === 'authenticated' ? effectiveSession.role : undefined} initialData={homepageData} initialState={homepageInitialState} />
    ) : isPublicPropertyListing ? (
      <PublicPropertyListing url={url} locale={locale} initialData={propertyListData} initialQuery={propertyListQuery} initialState={propertyListInitialState} />
    ) : isPublicPropertyDetails ? (
      <PublicPropertyDetailsPage url={url} locale={locale} initialData={propertyDetailsData} initialState={propertyDetailsInitialState} authClient={authClient} />
    ) : isPublicPropertyComparison ? (
      <PublicPropertyComparison url={url} locale={locale} initialData={propertyComparisonData} initialState={propertyComparisonInitialState} />
    ) : isPublicDevelopers ? (
      <PublicDevelopers url={url} locale={locale} initialData={developerListData} initialQuery={developerListQuery} initialState={developerListInitialState} />
    ) : isPublicDeveloperProfile ? (
      <PublicDeveloperProfile url={url} locale={locale} initialData={developerProfileData} initialState={developerProfileInitialState} authClient={authClient} />
    ) : isPublicArticles ? (
      <PublicArticles url={url} locale={locale} initialData={articleListData} initialQuery={articleListQuery} initialState={articleListInitialState} />
    ) : isPublicArticleDetails ? (
      <PublicArticleDetails url={url} locale={locale} initialData={articleDetailsData} initialState={articleDetailsInitialState} relatedArticles={relatedArticles} loadRelated={defaultPublicArticleListLoader} />
    ) : isPublicCommunity ? (
      <PublicCommunity url={url} locale={locale} session={session} authClient={authClient} initialData={communityData} initialState={communityInitialState} />
    ) : isPublicAbout ? (
      <PublicAbout locale={locale} initialData={aboutData} initialState={aboutInitialState} />
    ) : isPublicTeam ? (
      <PublicTeam locale={locale} initialData={teamData} initialState={teamInitialState} />
    ) : isAuthRoute ? (
      <AuthPage
        url={url}
        locale={locale}
        client={authFlowClient}
        onAuthenticated={snapshot => {
          if (typeof window === 'undefined') return;
          window.location.assign(authCompletionHref(url, snapshot.user?.roleType, locale));
        }}
      />
    ) : isAdminUserGuide ? (
      <Suspense fallback={<p role="status">{locale === 'ar' ? 'جارٍ تحميل دليل الاستخدام…' : 'Loading the user guide…'}</p>}><AdminUserGuide locale={locale} session={effectiveSession} authClient={authClient} /></Suspense>
    ) : Dashboard ? (
      <Suspense fallback={<SessionLoading locale={locale} inShell />}>
        <Dashboard url={url} locale={locale} copy={copy} session={effectiveSession} authClient={authClient} authSnapshot={authSnapshot} />
      </Suspense>
    ) : <NotFoundPage copy={copy} url={url} />
  ) : guard.reason === 'not_found' ? (
    <NotFoundPage copy={copy} url={url} />
  ) : guard.reason === 'forbidden' ? (
    providerAdvertisingId && effectiveSession.status === 'authenticated' && effectiveSession.role === 'admin' ? <main id="main-content"><p>{locale === 'ar' ? 'هذا رابط مقدم العقار؛ افتح الطلب من الإدارة.' : 'This is a provider link; open the request in administration.'}</p><a href={`/admin/ads/requests?requestId=${providerAdvertisingId}&lang=${locale}`}>{locale === 'ar' ? 'إدارة طلب الإعلان' : 'Manage ad request'}</a></main> : <ForbiddenPage copy={copy} />
  ) : (
    <AuthenticationRequiredPage copy={copy} url={url} />
  );

  if (protectedRoute && authSnapshot?.status === 'error') return <main role="alert" style={{ padding: '2rem', textAlign: 'center' }}>
    <p>{locale === 'ar' ? 'تعذر استعادة الاتصال بحسابك. أعد المحاولة لاستكمال الصفحة.' : 'Unable to reconnect to your account. Retry to continue.'}</p>
    <button type="button" onClick={() => { void authClient?.refresh().catch(() => undefined); }}>{locale === 'ar' ? 'إعادة المحاولة' : 'Retry'}</button>
  </main>;
  if (protectedRoute && !authResolutionComplete) return <SessionLoading locale={locale} />;

  return (
    <RouteErrorBoundary key={route.id} copy={copy}>
      <RouteShell route={route} locale={locale} copy={copy} assets={assets} authClient={authClient} onLocaleChange={onLocaleChange}>

        <PublicAuthRoleContext.Provider key={protectedRoute ? (authSnapshot?.status ?? 'server') : 'public'} value={effectiveSession.status === 'authenticated' ? effectiveSession.role : undefined}>
          <PublicPriceDisplay initialValue={priceRounding} active={route.kind === 'matched' && route.surface === 'public'}>{content}</PublicPriceDisplay>
        </PublicAuthRoleContext.Provider>
      </RouteShell>
    </RouteErrorBoundary>
  );
}
