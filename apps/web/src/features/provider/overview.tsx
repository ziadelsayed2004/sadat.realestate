import { useEffect, useMemo, useRef, useState } from 'react';
import type { PropertyData, SupportedLocale } from '@sadat-real-estate/contracts';
import { ApiClientError } from '../contracts/index.ts';
import type { RouteSession } from '../routing/index.ts';
import { Badge, StateMessage } from '../design_system/index.ts';
import { getProviderCopy, type ProviderOverviewBaseState } from './copy.ts';
import {
  createProviderOverviewLoader,
  type ProviderAuthorizationSource,
  type ProviderOverviewData,
  type ProviderOverviewLoader
} from './data.ts';
import './styles.css';
import { DashboardAccountMenu, UserGuideIcon } from '../dashboard_account/menu.tsx';
import { createProviderNotificationsLoader, type ProviderNotificationsLoader } from './notifications-data.ts';
import type { NotificationListData } from '@sadat-real-estate/contracts';
import { providerPropertyOpenPath } from './property-path.ts';
import { DashboardHeaderTools, DashboardLanguage, useDashboardNavigation } from '../dashboard_account/chrome.tsx';

export type ProviderOverviewViewState = ProviderOverviewBaseState;

export interface ProviderOverviewProps {
  readonly locale: SupportedLocale;
  readonly session: RouteSession;
  readonly authClient?: ProviderAuthorizationSource | undefined;
  readonly apiOrigin?: string | undefined;
  readonly initialData?: ProviderOverviewData | undefined;
  readonly initialState?: 'loading' | 'retry' | undefined;
  readonly load?: ProviderOverviewLoader | undefined;
  readonly loadNotifications?: ProviderNotificationsLoader | undefined;
}

function stateForError(error: unknown): Exclude<ProviderOverviewViewState, 'loading' | 'empty' | 'success'> {
  if (error instanceof ApiClientError && (error.status === 401 || error.status === 403)) return 'permission';
  if (error instanceof ApiClientError && (error.code === 'NETWORK_ERROR' || error.code === 'ABORTED')) return 'retry';
  return 'error';
}

function stateForData(data: ProviderOverviewData): ProviderOverviewViewState {
  return data.application.status === 'approved' && data.properties.total === 0 ? 'empty' : 'success';
}

function localeForProviderPath(locale: SupportedLocale, path: string): string {
  const url = new URL(path, 'http://sadat-real-estate.local');
  url.searchParams.set('lang', locale);
  return `${url.pathname}${url.search}${url.hash}`;
}

function localizedValue(value: PropertyData['name'], locale: SupportedLocale): string {
  return value[locale] ?? value.ar ?? value.en ?? '—';
}

function StatePanel({ state, locale, onRetry }: { readonly state: Exclude<ProviderOverviewViewState, 'success' | 'empty'>; readonly locale: SupportedLocale; readonly onRetry: () => void }) {
  const copy = getProviderCopy(locale);
  const message = copy.states[state];
  return (
    <section className="provider-dashboard__state" data-state={state} aria-label={message.title}>
      <StateMessage state={state} title={message.title} message={message.body} loadingVariant="cards" onRetry={state === 'retry' ? onRetry : undefined} retryLabel={copy.retry} />
      {state === 'error' ? <button type="button" className="provider-dashboard__secondary-action" onClick={onRetry}>{copy.retry}</button> : null}
    </section>
  );
}

const navigationItems = [
  ['overview', '/provider'],
  ['properties', '/provider/properties'],
  ['addProperty', '/provider/properties/new/basic'],
  ['projects', '/provider/projects'],
  ['requests', '/provider/customer-requests'],
  ['advertising', '/provider/ads'],
  ['commission', '/provider/commission'],
  ['notifications', '/provider/notifications'],
  ['settings', '/provider/settings']
] as const;

type ProviderNavigationIcon = Readonly<{ readonly default: string; readonly active: string }>;

const providerNavigationAssetRoot = '/assets/canonical/provider/navigation';
const providerNavigationIconContainerStyle = { display: 'inline-flex', flex: '0 0 19px', width: 19, height: 19, alignItems: 'center', justifyContent: 'center' } as const;
const providerNavigationIconStyle = { display: 'block', width: 19, height: 19, objectFit: 'contain', pointerEvents: 'none' } as const;
const navigationIcons: Readonly<Record<(typeof navigationItems)[number][0], ProviderNavigationIcon>> = {
  overview: { default: `${providerNavigationAssetRoot}/overview.svg`, active: `${providerNavigationAssetRoot}/overview-active.svg` },
  properties: { default: `${providerNavigationAssetRoot}/properties.svg`, active: `${providerNavigationAssetRoot}/properties-active.svg` },
  addProperty: { default: `${providerNavigationAssetRoot}/add-property.svg`, active: `${providerNavigationAssetRoot}/add-property-active.svg` },
  projects: { default: `${providerNavigationAssetRoot}/projects.svg`, active: `${providerNavigationAssetRoot}/projects-active.svg` },
  requests: { default: `${providerNavigationAssetRoot}/requests.svg`, active: `${providerNavigationAssetRoot}/requests-active.svg` },
  advertising: { default: `${providerNavigationAssetRoot}/advertising.svg`, active: `${providerNavigationAssetRoot}/advertising-active.svg` },
  commission: { default: `${providerNavigationAssetRoot}/commission.svg`, active: `${providerNavigationAssetRoot}/commission-active.svg` },
  notifications: { default: `${providerNavigationAssetRoot}/notifications.svg`, active: `${providerNavigationAssetRoot}/notifications-active.svg` },
  settings: { default: `${providerNavigationAssetRoot}/settings.svg`, active: `${providerNavigationAssetRoot}/settings-active.svg` }
};

function navigationLabel(copy: ReturnType<typeof getProviderCopy>, id: (typeof navigationItems)[number][0]): string {
  return id === 'addProperty' ? copy.overview.addProperty : copy.nav[id];
}

function navigationItemIsActive(id: (typeof navigationItems)[number][0], path: string, activePath: string): boolean {
  if (id === 'overview') return activePath === path;
  if (id === 'properties') return activePath === path || (activePath.startsWith('/provider/properties/') && !activePath.startsWith('/provider/properties/new/'));
  if (id === 'addProperty') return activePath === path;
  if (id === 'requests') return activePath.startsWith(path) || activePath === '/provider/viewings';
  return activePath.startsWith(path);
}

export function ProviderNavigation({ locale, activePath, authClient, unreadCount = 0, onProjectAccess }: { readonly locale: SupportedLocale; readonly activePath: string; readonly authClient?: ProviderAuthorizationSource | undefined; readonly unreadCount?: number; readonly onProjectAccess?: ((allowed: boolean | undefined) => void) | undefined }) {
  const copy = getProviderCopy(locale);
  const [signingOut, setSigningOut] = useState(false);
  const { open: mobileMenuOpen, setOpen: setMobileMenuOpen } = useDashboardNavigation();
  const [projectAccess, setProjectAccess] = useState<boolean | undefined>(() => authClient?.getProviderApplicationStatus ? false : undefined);
  const [applicationStatus, setApplicationStatus] = useState<ProviderOverviewData['application']['status'] | undefined>(() => {
    const user = authClient?.getSnapshot?.().user;
    return user?.roleType === 'provider' ? user.status === 'verified' ? 'approved' : 'pending_review' : undefined;
  });
  const navigationList = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const revealActive = () => {
      if (window.matchMedia?.('(min-width: 621px) and (max-width: 1100px)').matches) {
        navigationList.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
    };
    revealActive();
    window.addEventListener('resize', revealActive);
    return () => window.removeEventListener('resize', revealActive);
  }, [activePath]);
  useEffect(() => {
    let active = true;
    if (authClient?.getProviderApplicationStatus === undefined) return undefined;
    void authClient.getProviderApplicationStatus().then(application => {
      if (active) {
        const allowed = application.status === 'approved' && application.providerType === 'developer_company';
        setApplicationStatus(application.status);
        setProjectAccess(allowed);
        onProjectAccess?.(allowed);
      }
    }, () => {
      if (active) {
        setProjectAccess(undefined);
        onProjectAccess?.(undefined);
      }
    });
    return () => { active = false; };
  }, [authClient, onProjectAccess]);
  const providerLabel = locale === 'ar' ? 'مزود عقار' : 'Property provider';
  const websiteLabel = locale === 'ar' ? 'عرض الموقع' : 'View website';
  const logoutLabel = signingOut ? (locale === 'ar' ? 'جاري تسجيل الخروج…' : 'Signing out…') : (locale === 'ar' ? 'تسجيل الخروج' : 'Sign out');
  const signOut = () => {
    if (signingOut) return;
    setSigningOut(true);
    void (authClient?.logout?.() ?? Promise.resolve()).catch(() => undefined).finally(() => {
      if (typeof window !== 'undefined') window.location.assign(localeForProviderPath(locale, '/auth/login'));
    });
  };
  return (
    <>
      <header className="provider-dashboard__topbar" data-dashboard-header="true">
        <div className="dashboard-header-actions">
        <button className="provider-dashboard__menu-button" type="button" aria-expanded={mobileMenuOpen} aria-controls="provider-dashboard-navigation" onClick={() => setMobileMenuOpen(open => !open)}>
          <img src={`${providerNavigationAssetRoot}/menu.svg`} alt="" width="20" height="20" />
          <span className="a11y-visually-hidden">{locale === 'ar' ? 'فتح قائمة التنقل' : 'Open navigation menu'}</span>
        </button>
        {applicationStatus === undefined || applicationStatus === 'approved' ? <a className="provider-dashboard__topbar-notifications" href={localeForProviderPath(locale, '/provider/notifications')} aria-label={copy.nav.notifications}>
          <img src={navigationIcons.notifications.default} alt="" width="18" height="18" />{unreadCount > 0 ? <span className="provider-dashboard__notification-count">{new Intl.NumberFormat(locale).format(unreadCount)}</span> : null}
        </a> : null}
        <DashboardAccountMenu locale={locale} settingsHref={localeForProviderPath(locale, '/provider/settings')} guideHref={localeForProviderPath(locale, '/provider/user-guide')} signingOut={signingOut} onSignOut={signOut}><span className="provider-dashboard__topbar-avatar" aria-hidden="true">{locale === 'ar' ? 'م' : 'P'}</span></DashboardAccountMenu>
        </div>
        <DashboardHeaderTools locale={locale}>
          <a className="dashboard-header-brand" href={localeForProviderPath(locale, '/')} aria-label={websiteLabel}><img src="/assets/sadat-real-estate-logo.png" alt="" width="56" height="49" /></a>
        </DashboardHeaderTools>
      </header>
      {mobileMenuOpen ? <button className="provider-dashboard__navigation-backdrop" type="button" aria-label={locale === 'ar' ? 'إغلاق قائمة التنقل' : 'Close navigation menu'} onClick={() => setMobileMenuOpen(false)} /> : null}
      <nav id="provider-dashboard-navigation" className="provider-dashboard__navigation" aria-label={copy.overview.eyebrow} data-mobile-open={mobileMenuOpen ? 'true' : undefined}>
        <div className="provider-dashboard__brand">
          <img src="/assets/sadat-real-estate-logo.png" alt="" width="636" height="557" />
        </div>
        <span className="provider-dashboard__navigation-title">{copy.overview.eyebrow}</span>
        <ul ref={navigationList} id="provider-navigation-list">
          {navigationItems.filter(([id]) => (applicationStatus === undefined || applicationStatus === 'approved' || id === 'overview' || id === 'settings') && (id !== 'projects' || projectAccess !== false)).map(([id, path]) => {
            const active = navigationItemIsActive(id, path, activePath);
            const icon = navigationIcons[id];
            return (
              <li key={id} data-provider-nav={id}>
                <a href={localeForProviderPath(locale, path)} aria-current={active ? 'page' : undefined} data-active={active ? 'true' : undefined}>
                  <span aria-hidden="true" className="provider-dashboard__navigation-icon" style={providerNavigationIconContainerStyle}>
                    <img src={active ? icon.active : icon.default} alt="" width={19} height={19} style={providerNavigationIconStyle} />
                  </span>
                  <span>{navigationLabel(copy, id)}</span>
                  {id === 'notifications' && unreadCount > 0 ? <span className="provider-dashboard__notification-count">{new Intl.NumberFormat(locale).format(unreadCount)}</span> : null}
                </a>
              </li>
            );
          })}
          <li data-provider-nav="userGuide"><a href={localeForProviderPath(locale, '/provider/user-guide')} aria-current={activePath === '/provider/user-guide' ? 'page' : undefined} data-active={activePath === '/provider/user-guide' ? 'true' : undefined} onClick={() => setMobileMenuOpen(false)}><span aria-hidden="true" className="provider-dashboard__navigation-icon" style={providerNavigationIconContainerStyle}><UserGuideIcon /></span><span>{locale === 'ar' ? 'دليل الاستخدام' : 'User guide'}</span></a></li>
          <li data-provider-nav="website">
            <a href={localeForProviderPath(locale, '/')} aria-label={websiteLabel} onClick={() => setMobileMenuOpen(false)}>
              <span aria-hidden="true">↗</span><span>{websiteLabel}</span>
            </a>
          </li>
          <li className="provider-dashboard__mobile-logout">
            <button type="button" onClick={signOut} disabled={signingOut} aria-label={logoutLabel}>
              <img src={`${providerNavigationAssetRoot}/logout.svg`} alt="" width="19" height="19" />
            </button>
          </li>
        </ul>
        <footer className="provider-dashboard__navigation-footer">
          <DashboardLanguage locale={locale} />
          <div className="provider-dashboard__navigation-profile"><strong>{providerLabel}</strong><small>{locale === 'ar' ? 'حساب مزود عقار' : 'Provider account'}</small></div>
          <button type="button" onClick={signOut} disabled={signingOut}><img src={`${providerNavigationAssetRoot}/logout.svg`} alt="" width="16" height="16" />{logoutLabel}</button>
        </footer>
      </nav>
    </>
  );
}

function MetricCard({ label, detail, value, tone, unavailable, unavailableBody, href }: { readonly label: string; readonly detail?: string | undefined; readonly value: number | string; readonly tone: string; readonly unavailable?: boolean; readonly unavailableBody?: string | undefined; readonly href?: string }) {
  const Element = href ? 'a' : 'article';
  return (
    <Element href={href} aria-label={href ? label : undefined} style={href ? { color: 'inherit', textDecoration: 'none' } : undefined} className={`provider-dashboard__metric provider-dashboard__metric--${tone}`} data-testid={`provider-summary-${tone}`}>
      <span className="provider-dashboard__metric-icon" aria-hidden="true">{unavailable ? '—' : '•'}</span>
      <strong>{value}</strong>
      <span>{label}</span>
      {detail ? <small title={unavailableBody}>{detail}</small> : unavailableBody ? <small title={unavailableBody}>{unavailableBody}</small> : null}
    </Element>
  );
}

function DashboardInsights({ locale }: { readonly locale: SupportedLocale }) {
  const copy = getProviderCopy(locale);
  const chart = copy.overview.chart ?? { title: copy.overview.summaryTitle, unavailable: copy.overview.unavailableMetricBody };
  const actions = copy.overview.quickActions ?? {
    title: copy.overview.summaryTitle,
    properties: copy.nav.properties,
    addProperty: copy.overview.addProperty,
    requests: copy.nav.requests,
    settings: copy.nav.settings
  };
  return (
    <section className="provider-dashboard__insights" aria-label={chart.title}>
      <div className="provider-dashboard__chart provider-dashboard__empty" data-state="unavailable" aria-labelledby="provider-dashboard-chart-title">
        <h2 id="provider-dashboard-chart-title">{chart.title}</h2>
        <div className="provider-dashboard__chart-placeholder provider-dashboard__empty" role="status">
          <span aria-hidden="true">—</span>
          <p>{chart.unavailable}</p>
        </div>
      </div>
      <div className="provider-dashboard__quick-actions provider-dashboard__empty" aria-labelledby="provider-dashboard-quick-actions-title">
        <h2 id="provider-dashboard-quick-actions-title">{actions.title}</h2>
        <ul>
          <li><a href={localeForProviderPath(locale, '/provider/properties')}>{actions.properties}<span aria-hidden="true">‹</span></a></li>
          <li><a href={localeForProviderPath(locale, '/provider/properties/new/basic')}>{actions.addProperty}<span aria-hidden="true">‹</span></a></li>
          <li><a href={localeForProviderPath(locale, '/provider/customer-requests')}>{actions.requests}<span aria-hidden="true">‹</span></a></li>
          <li><a href={localeForProviderPath(locale, '/provider/settings')}>{actions.settings}<span aria-hidden="true">‹</span></a></li>
        </ul>
      </div>
    </section>
  );
}

function ApplicationStatusPanel({ data, locale, onRefresh }: { readonly data: ProviderOverviewData; readonly locale: SupportedLocale; readonly onRefresh: () => void }) {
  const copy = getProviderCopy(locale);
  const application = data.application;
  if (application.status === 'approved') return null;
  const canContinue = application.status === 'draft' || application.status === 'needs_information';
  const message = copy.application[application.status];
  return (
    <section className="provider-dashboard__application-status" data-provider-status={application.status} aria-labelledby="provider-application-status-title">
      <p className="provider-dashboard__eyebrow">{copy.overview.eyebrow}</p>
      <h1 id="provider-application-status-title">{message.title}</h1>
      <p>{message.body}</p>
      {application.reviewReason ? <p className="provider-dashboard__review-reason"><strong>{copy.reviewReason}</strong> {application.reviewReason}</p> : null}
      {canContinue ? <a className="provider-dashboard__primary-action" href={localeForProviderPath(locale, '/provider-application')}>{copy.continueApplication}</a> : null}
      {!canContinue ? <a className="provider-dashboard__primary-action" href={localeForProviderPath(locale, '/provider-application/status')}>{locale === 'ar' ? 'متابعة حالة الطلب' : 'Track application status'}</a> : null}
      <a className="provider-dashboard__secondary-action" href={localeForProviderPath(locale, '/provider/notifications')}>{locale === 'ar' ? 'إشعارات الإدارة' : 'Administration notifications'}</a>
      <button type="button" className="provider-dashboard__secondary-action" onClick={onRefresh}>{locale === 'ar' ? 'تحديث حالة الطلب' : 'Refresh application status'}</button>
    </section>
  );
}

function statusDate(value: string, locale: SupportedLocale): string {
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(value));
  } catch {
    return '—';
  }
}

function RecentProperties({ data, locale }: { readonly data: ProviderOverviewData; readonly locale: SupportedLocale }) {
  const copy = getProviderCopy(locale);
  if (data.properties.total === 0) {
    return <div className="provider-dashboard__empty" data-state="empty"><h3>{copy.overview.recentEmptyTitle}</h3><p>{copy.overview.recentEmptyBody}</p></div>;
  }
  const columns = copy.overview.recentColumns ?? {
    code: 'Code',
    property: copy.overview.recentTitle,
    status: copy.overview.summaryTitle,
    views: copy.overview.unavailableMetric,
    updated: copy.overview.recentTitle
  };
  const toneForStatus = (status: PropertyData['status']): 'success' | 'info' | 'warning' | 'error' | 'neutral' => {
    if (status === 'published' || status === 'approved') return 'success';
    if (status === 'pending_review') return 'info';
    if (status === 'needs_changes') return 'warning';
    if (status === 'rejected') return 'error';
    return 'neutral';
  };
  return (
    <div className="provider-dashboard__recent-table-wrap provider-properties__table-wrap">
      <table className="provider-dashboard__recent-table provider-properties__table" aria-label={copy.overview.recentTitle}>
        <thead>
          <tr><th scope="col">{columns.property}</th><th scope="col">{columns.status}</th><th scope="col">{columns.views}</th><th scope="col">{columns.updated}</th><th scope="col">{locale === 'ar' ? 'الإجراء' : 'Action'}</th></tr>
        </thead>
        <tbody>
          {data.properties.recent.map(property => {
            const href = localeForProviderPath(locale, providerPropertyOpenPath(property));
            return (
              <tr key={property.id}>
                <td><a className="provider-dashboard__draft-link" href={href}><strong>{localizedValue(property.name, locale)}</strong></a></td>
                <td data-label={columns.status}><Badge tone={toneForStatus(property.status)}>{copy.propertyStatuses[property.status]}</Badge></td>
                <td data-label={columns.views}>{data.activity.propertyMonthlyViews?.[property.id] === undefined ? <span className="provider-dashboard__unavailable-value">{copy.unavailable}</span> : new Intl.NumberFormat(locale).format(data.activity.propertyMonthlyViews[property.id]!)}</td>
                <td data-label={columns.updated}><time dateTime={property.updatedAt}>{statusDate(property.updatedAt, locale)}</time></td>
                <td><a className="provider-dashboard__draft-link" href={href}>{property.status === 'draft' ? locale === 'ar' ? 'استكمال المسودة' : 'Continue draft' : copy.overview.openProperty}</a></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function OverviewContent({ data, locale }: { readonly data: ProviderOverviewData; readonly locale: SupportedLocale }) {
  const copy = getProviderCopy(locale);
  const numberFormat = new Intl.NumberFormat(locale);
  const details = copy.overview.cardDetails;
  const dashboardTitle = locale === 'ar' ? 'لوحة التحكم' : 'Dashboard';
  const dashboardWelcome = locale === 'ar' ? 'مرحباً بك' : 'Welcome';
  return (
    <>
      <div className="provider-dashboard__heading-row">
        <div>
          <p className="provider-dashboard__eyebrow">{copy.overview.eyebrow}</p>
          <h1>{dashboardTitle}</h1>
          <p>{dashboardWelcome}</p>
          <div className="provider-dashboard__account-type"><Badge tone="neutral">{copy.accountType.label}: {copy.accountType.types[data.application.providerType]}</Badge></div>
        </div>
        <a className="provider-dashboard__primary-action" href={localeForProviderPath(locale, '/provider/properties/new/basic')}><span aria-hidden="true">＋</span>{copy.overview.addProperty}</a>
      </div>
      <section className="provider-dashboard__summary" aria-labelledby="provider-summary-title">
        <div className="provider-dashboard__section-heading"><h2 id="provider-summary-title">{copy.overview.summaryTitle}</h2></div>
        <div className="provider-dashboard__metric-grid">
          <MetricCard label={copy.overview.cards.total} detail={details?.total} value={numberFormat.format(data.properties.total)} tone="total" href={localeForProviderPath(locale, '/provider/properties')} />
          <MetricCard label={copy.overview.cards.published} detail={details?.published} value={numberFormat.format(data.properties.published)} tone="published" href={localeForProviderPath(locale, '/provider/properties?status=published')} />
          <MetricCard label={copy.overview.cards.pending} detail={details?.pending} value={numberFormat.format(data.properties.pendingReview)} tone="pending" href={localeForProviderPath(locale, '/provider/properties?status=pending_review')} />
          <MetricCard label={copy.overview.additionalCards?.needsChanges ?? copy.overview.unavailableMetric} detail={details?.needsChanges} value={numberFormat.format(data.properties.needsChanges)} tone="needs-changes" href={localeForProviderPath(locale, '/provider/properties?status=needs_changes')} />
          <MetricCard label={copy.overview.additionalCards?.booked ?? copy.overview.unavailableMetric} detail={details?.booked} value={numberFormat.format(data.activity.bookedViewings)} tone="booked" href={localeForProviderPath(locale, '/provider/viewings?status=confirmed')} />
          <MetricCard label={copy.overview.cards.drafts} detail={details?.drafts} value={numberFormat.format(data.properties.drafts)} tone="drafts" href={localeForProviderPath(locale, '/provider/properties?status=draft')} />
          <MetricCard label={copy.overview.additionalCards?.views ?? copy.overview.unavailableMetric} detail={details?.views} value={data.activity.monthlyViews === undefined ? copy.unavailable : numberFormat.format(data.activity.monthlyViews)} tone="views" unavailable={data.activity.monthlyViews === undefined} unavailableBody={data.activity.monthlyViews === undefined ? copy.overview.unavailableMetricBody : undefined} href={localeForProviderPath(locale, '/provider#provider-recent-title')} />
          <MetricCard label={copy.overview.additionalCards?.customerRequests ?? copy.overview.unavailableMetric} detail={details?.customerRequests} value={numberFormat.format(data.activity.customerRequests)} tone="customer-requests" href={localeForProviderPath(locale, '/provider/customer-requests')} />
        </div>
      </section>
      <DashboardInsights locale={locale} />
      <section className="provider-dashboard__recent" aria-labelledby="provider-recent-title">
        <div className="provider-dashboard__section-heading"><h2 id="provider-recent-title">{copy.overview.recentTitle}</h2></div>
        <RecentProperties data={data} locale={locale} />
      </section>
    </>
  );
}

export function ProviderOverview({ locale, session, authClient, apiOrigin, initialData, initialState = 'loading', load, loadNotifications }: ProviderOverviewProps) {
  const source = useMemo(() => load ?? createProviderOverviewLoader({ apiOrigin, authorization: authClient }), [apiOrigin, authClient, load]);
  const notificationsSource = useMemo(() => loadNotifications ?? createProviderNotificationsLoader({ apiOrigin, authorization: authClient }), [apiOrigin, authClient, loadNotifications]);
  const [notifications, setNotifications] = useState<NotificationListData | undefined>();
  const [notificationsFailed, setNotificationsFailed] = useState(false);
  const [notificationAttempt, setNotificationAttempt] = useState(0);
  const [state, setState] = useState<ProviderOverviewViewState>(() => initialData === undefined ? initialState : stateForData(initialData));
  const [data, setData] = useState<ProviderOverviewData | undefined>(initialData);
  const [attempt, setAttempt] = useState(0);
  const sessionRole = session.status === 'authenticated' ? session.role : undefined;
  const path = typeof window === 'undefined' ? '/provider' : new URL(window.location.href).pathname.replace(/\/+$/u, '') || '/';

  useEffect(() => {
    if (session.status !== 'authenticated' || sessionRole !== 'provider' || data?.application.status !== 'approved' || (!authClient && !loadNotifications)) {
      setNotifications(undefined);
      return undefined;
    }
    let controller: AbortController | undefined;
    const refresh = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      controller?.abort();
      const request = new AbortController();
      controller = request;
      void notificationsSource({ page: 1, limit: 3, unreadOnly: true }, request.signal).then(next => {
        if (!request.signal.aborted) { setNotifications(next); setNotificationsFailed(false); }
      }).catch(() => { if (!request.signal.aborted) setNotificationsFailed(true); });
    };
    refresh();
    const timer = window.setInterval(refresh, 45_000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { controller?.abort(); window.clearInterval(timer); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [authClient, data?.application.status, loadNotifications, notificationAttempt, notificationsSource, session.status, sessionRole]);

  useEffect(() => {
    if (session.status !== 'authenticated' || sessionRole !== 'provider') {
      setState('permission');
      return undefined;
    }
    if (initialData !== undefined && attempt === 0) return undefined;
    const controller = new AbortController();
    setState('loading');
    void source(controller.signal).then(nextData => {
      if (controller.signal.aborted) return;
      setData(nextData);
      setState(stateForData(nextData));
    }).catch(error => {
      if (controller.signal.aborted) return;
      setState(stateForError(error));
    });
    return () => controller.abort();
  }, [attempt, initialData, session.status, sessionRole, source]);

  return (
    <section className="provider-dashboard" data-screen-id="PRV-01" data-route="/provider" data-device-scope="desktop">
      <ProviderNavigation locale={locale} activePath={path} authClient={authClient} unreadCount={notifications?.unreadCount ?? 0} />
      <div className="provider-dashboard__content">
        {session.status === 'authenticated' && sessionRole === 'provider' && data?.application.status === 'approved' && ((notifications?.items.length ?? 0) > 0 || notificationsFailed) ? <section className="provider-dashboard__notifications-preview" aria-label={locale === 'ar' ? 'إشعارات جديدة' : 'New notifications'}>
          <div className="provider-dashboard__section-heading"><h2>{locale === 'ar' ? 'إشعارات جديدة' : 'New notifications'} {notifications?.unreadCount ? <span>({new Intl.NumberFormat(locale).format(notifications.unreadCount)})</span> : null}</h2><a href={localeForProviderPath(locale, '/provider/notifications')}>{locale === 'ar' ? 'عرض كل الإشعارات' : 'View all notifications'}</a></div>
          {notificationsFailed ? <p role="alert">{locale === 'ar' ? 'تعذر تحديث الإشعارات.' : 'Could not refresh notifications.'} <button className="provider-dashboard__secondary-action" type="button" onClick={() => setNotificationAttempt(value => value + 1)}>{locale === 'ar' ? 'إعادة المحاولة' : 'Retry'}</button></p> : null}
          <ul>{notifications?.items.map(item => <li key={item.id}><strong>{localizedValue(item.title, locale)}</strong>{item.message ? <p>{localizedValue(item.message, locale)}</p> : null}<a href={localeForProviderPath(locale, item.link?.startsWith('/provider/') ? item.link : '/provider/notifications')}>{locale === 'ar' ? 'عرض التفاصيل' : 'View details'}</a></li>)}</ul>
        </section> : null}
        {state === 'loading' || state === 'retry' || state === 'error' || state === 'permission' ? <StatePanel state={state} locale={locale} onRetry={() => setAttempt(value => value + 1)} /> : null}
        {(state === 'success' || state === 'empty') && data !== undefined ? (
          data.application.status === 'approved' ? <OverviewContent data={data} locale={locale} /> : <ApplicationStatusPanel data={data} locale={locale} onRefresh={() => setAttempt(value => value + 1)} />
        ) : null}
      </div>
    </section>
  );
}
