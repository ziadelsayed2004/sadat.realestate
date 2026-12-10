import { CompanyPhoto } from '../design_system/company-photo.tsx';
import { CompanyEditor } from './company-editor.tsx';
import { OfficeIdentitySubscription } from './identity-subscription.tsx';
import { ProviderSubscriptionGuide } from './subscription-guide.tsx';
import { useAdminAttentionRead } from '../routing/admin-attention.tsx';
import { useEffect, useMemo, useState } from 'react';
import type {
  AdminAccountUserData,
  AdminAccountUserListData,
  AdminAccountUserListQuery,
  AdminProviderData,
  AdminProviderDocumentData,
  AdminProviderListData,
  AdminProviderListQuery,
  ProviderReviewAction,
  ProviderType,
  SupportedLocale
} from '@sadat-real-estate/contracts';
import { ApiClientError } from '../contracts/index.ts';
import { Button, StateMessage, Toast } from '../design_system/index.ts';
import type { RouteSession } from '../routing/index.ts';
import { AdminNavigation } from '../admin/index.ts';
import {
  createAdminDocumentAccessLoader,
  createAdminProviderLoader,
  createAdminProviderReviewer,
  createAdminProvidersLoader,
  createAdminUserLoader,
  createAdminUsersLoader,
  type AdminAccountsAuthorizationSource,
  type AdminDocumentAccessLoader,
  type AdminProviderLoader,
  type AdminProviderReviewer,
  type AdminProvidersLoader,
  type AdminUserLoader,
  type AdminUsersLoader
} from './data.ts';
import { getAdminAccountsCopy, type AdminAccountsState, type AdminAccountsView } from './copy.ts';
import './styles.css';
import { AccountActions } from './account-actions.tsx';
import { DeleteAccount } from './delete-account.tsx';

type UserRoleFilter = 'all' | 'seeker' | 'provider';
type UserStatusFilter = 'all' | NonNullable<AdminAccountUserListQuery['status']>;
type ProviderStatusFilter = 'all' | NonNullable<AdminProviderListQuery['status']>;
type ProviderTypeFilter = 'all' | ProviderType;

export interface AdminAccountsProps {
  readonly locale: SupportedLocale;
  readonly session: RouteSession;
  readonly view: AdminAccountsView;
  readonly detailId?: string | undefined;
  readonly authClient?: AdminAccountsAuthorizationSource | undefined;
  readonly apiOrigin?: string | undefined;
  readonly initialListData?: AdminAccountUserListData | AdminProviderListData | undefined;
  readonly initialUserData?: AdminAccountUserData | undefined;
  readonly initialProviderData?: AdminProviderData | undefined;
  readonly initialState?: AdminAccountsState | undefined;
  readonly loadUsers?: AdminUsersLoader | undefined;
  readonly loadUser?: AdminUserLoader | undefined;
  readonly loadProviders?: AdminProvidersLoader | undefined;
  readonly loadProvider?: AdminProviderLoader | undefined;
  readonly loadDocumentAccess?: AdminDocumentAccessLoader | undefined;
  readonly reviewProvider?: AdminProviderReviewer | undefined;
}

function localePath(locale: SupportedLocale, path: string): string {
  const url = new URL(path, 'http://sadat-real-estate.local');
  url.searchParams.set('lang', locale);
  return `${url.pathname}${url.search}${url.hash}`;
}

function stateForError(error: unknown, detail: boolean): Exclude<AdminAccountsState, 'loading' | 'empty' | 'success'> {
  if (error instanceof ApiClientError && (error.status === 401 || error.status === 403)) return 'permission';
  if (detail && error instanceof ApiClientError && error.status === 404) return 'not_found';
  if (error instanceof ApiClientError && (error.code === 'NETWORK_ERROR' || error.code === 'ABORTED')) return 'retry';
  return 'error';
}

function dateLabel(value: string | undefined, locale: SupportedLocale): string {
  if (value === undefined) return '—';
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(value));
  } catch {
    return '—';
  }
}

function numberLabel(value: number, locale: SupportedLocale): string {
  return new Intl.NumberFormat(locale).format(value);
}

function userName(user: AdminAccountUserData): string {
  return user.displayName ?? user.email ?? user.phone ?? user.id;
}

function providerName(provider: AdminProviderData): string {
  return provider.displayName ?? provider.accountOwnerFullName ?? provider.legalBusinessName ?? provider.tradeName ?? provider.email ?? provider.id;
}

function toneFor(value: string): 'success' | 'warning' | 'error' | 'info' | 'neutral' {
  if (value === 'verified' || value === 'approved' || value === 'clean') return 'success';
  if (value === 'pending_review' || value === 'needs_information' || value === 'needs_replacement' || value === 'scan_pending') return 'warning';
  if (value === 'rejected' || value === 'suspended' || value === 'restricted' || value === 'infected' || value === 'scan_failed') return 'error';
  if (value === 'draft' || value === 'uploaded') return 'info';
  return 'neutral';
}

function StatusBadge({ label, value }: { readonly label: string; readonly value: string }) {
  return <span className="admin-accounts__badge" data-tone={toneFor(value)} data-status={value}>{label}</span>;
}

interface AccountMetricDefinition {
  readonly label: string;
  readonly value: number;
  readonly color: string;
}

function accountMetricLabels(locale: SupportedLocale, view: AdminAccountsView): ReadonlyArray<string> {
  const labels = getAdminAccountsCopy(locale).metricLabels;
  if (view === 'seekers') return [labels.totalSeekers, labels.matched, labels.verified, labels.pending, labels.restricted];
  if (view === 'providers') return [labels.totalProviders, labels.loaded, labels.pending, labels.approved, labels.rejected, labels.suspended];
  if (view === 'verification') return [labels.totalRequests, labels.loaded, labels.pending, labels.needsInformation, labels.approved, labels.rejected];
  return [labels.totalAccounts, labels.matched, labels.seekers, labels.providers, labels.verified, labels.pending];
}

function accountMetrics(view: AdminAccountsView, data: AdminAccountUserListData | AdminProviderListData): ReadonlyArray<AccountMetricDefinition> {
  if (view === 'users' || view === 'seekers') {
    const items = (data as AdminAccountUserListData).items;
    const summary = (data as AdminAccountUserListData).summary;
    const count = (predicate: (item: AdminAccountUserListData['items'][number]) => boolean) => items.filter(predicate).length;
    const values = view === 'seekers'
      ? [summary?.total ?? data.total, data.total, summary?.verified ?? count(item => item.status === 'verified'), summary?.pending ?? count(item => item.status === 'pending_review'), summary?.restricted ?? count(item => item.status === 'restricted')]
      : [summary?.total ?? data.total, data.total, summary?.seekers ?? count(item => item.roleType === 'seeker'), summary?.providers ?? count(item => item.roleType === 'provider'), summary?.verified ?? count(item => item.status === 'verified'), summary?.pending ?? count(item => item.status === 'pending_review')];
    return values.map((value, index) => ({ label: accountMetricLabels('en', view)[index] ?? '', value, color: ['#1b2942', '#2f68c9', '#00854a', '#155b4f', '#00854a', '#bf6500'][index] ?? '#1b2942' }));
  }
  const items = (data as AdminProviderListData).items;
  const count = (predicate: (item: AdminProviderListData['items'][number]) => boolean) => items.filter(predicate).length;
  const values = view === 'verification'
    ? [data.total, items.length, count(item => item.applicationStatus === 'pending_review'), count(item => item.applicationStatus === 'needs_information'), count(item => item.applicationStatus === 'approved'), count(item => item.applicationStatus === 'rejected')]
    : [data.total, items.length, count(item => item.applicationStatus === 'pending_review'), count(item => item.applicationStatus === 'approved'), count(item => item.applicationStatus === 'rejected'), count(item => item.accountStatus === 'suspended')];
  return values.map((value, index) => ({ label: accountMetricLabels('en', view)[index] ?? '', value, color: ['#1b2942', '#2f68c9', '#bf6500', '#00854a', '#df1c2e', '#bf6500'][index] ?? '#1b2942' }));
}

function AccountMetricStrip({ view, data, locale }: { readonly view: AdminAccountsView; readonly data: AdminAccountUserListData | AdminProviderListData; readonly locale: SupportedLocale }) {
  const definitions = accountMetrics(view, data);
  const localizedLabels = accountMetricLabels(locale, view);
  return (
    <section aria-label={getAdminAccountsCopy(locale).common.metricsLabel} className="admin-dashboard__metric-section" style={{ marginBlockStart: 0 }}>
      <div className="admin-dashboard__metric-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))' }}>
        {definitions.map((definition, index) => (
          <article className="admin-dashboard__metric" data-testid={index === 0 ? 'admin-accounts-total' : `admin-accounts-metric-${index}`} key={`${definition.label}-${index}`}>
            <strong style={{ color: definition.color }}>{numberLabel(definition.value, locale)}</strong>
            <span>{localizedLabels[index] ?? definition.label}</span>
          </article>
        ))}
      </div>
    </section>
  );
}

function AccountFilterStrips({ view, locale, statusFilter, providerTypeFilter, onStatusChange, onProviderTypeChange }: {
  readonly view: AdminAccountsView;
  readonly locale: SupportedLocale;
  readonly statusFilter: UserStatusFilter | ProviderStatusFilter;
  readonly providerTypeFilter: ProviderTypeFilter;
  readonly onStatusChange: (value: UserStatusFilter | ProviderStatusFilter) => void;
  readonly onProviderTypeChange: (value: ProviderTypeFilter) => void;
}) {
  const copy = getAdminAccountsCopy(locale);
  const allLabel = copy.users.all;
  const statusEntries = Object.entries(view === 'users' || view === 'seekers' ? copy.accountStatusLabels : copy.statusLabels);
  const typeEntries = Object.entries(copy.providerTypeLabels);
  const strip = (label: string, entries: ReadonlyArray<readonly [string, string]>, active: string, onChange: (value: string) => void) => (
      <div role="group" aria-label={label} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBlockEnd: 12, padding: 8, border: '1px solid #e3e5e7', borderRadius: 16, background: '#fff', boxShadow: '0 6px 16px #3232320d' }}>
      {[['all', allLabel] as const, ...entries].map(([value, optionLabel]) => {
        const selected = active === value;
        return <button aria-pressed={selected} data-filter-value={value} key={value} onClick={() => onChange(value)} style={{ minHeight: 38, padding: '8px 16px', border: 0, borderRadius: 999, background: selected ? '#155b4f' : 'transparent', color: selected ? '#fff' : '#69768b', cursor: 'pointer', fontWeight: 800 }} type="button">{optionLabel}</button>;
      })}
    </div>
  );
  return (
    <>
      {view === 'providers' ? strip(copy.common.providerTypeFilter, typeEntries, providerTypeFilter, value => onProviderTypeChange(value as ProviderTypeFilter)) : null}
      {view === 'providers' || view === 'verification' ? strip(copy.common.recordStatusFilter, statusEntries, statusFilter, value => onStatusChange(value as UserStatusFilter | ProviderStatusFilter)) : null}
    </>
  );
}

function StatePanel({ state, locale, onRetry, detail = false }: { readonly state: Exclude<AdminAccountsState, 'success' | 'empty' | 'not_found'>; readonly locale: SupportedLocale; readonly onRetry: () => void; readonly detail?: boolean }) {
  const copy = getAdminAccountsCopy(locale);
  const message = copy.states[state];
  return (
    <section className="admin-accounts__state" data-state={state} aria-label={message.title}>
      <StateMessage state={state} loadingVariant={detail ? 'form' : 'table'} title={message.title} message={message.body} onRetry={state === 'retry' ? onRetry : undefined} retryLabel={copy.actions.retry} />
      {state === 'error' ? <Button variant="secondary" size="sm" onClick={onRetry}>{copy.actions.retry}</Button> : null}
    </section>
  );
}

function FilterBar({
  locale,
  view,
  searchInput,
  roleFilter,
  statusFilter,
  providerTypeFilter,
  onSearchChange,
  onRoleChange,
  onStatusChange,
  onProviderTypeChange,
  onSubmit,
  onClear
}: {
  readonly locale: SupportedLocale;
  readonly view: AdminAccountsView;
  readonly searchInput: string;
  readonly roleFilter: UserRoleFilter;
  readonly statusFilter: UserStatusFilter | ProviderStatusFilter;
  readonly providerTypeFilter: ProviderTypeFilter;
  readonly onSearchChange: (value: string) => void;
  readonly onRoleChange: (value: UserRoleFilter) => void;
  readonly onStatusChange: (value: UserStatusFilter | ProviderStatusFilter) => void;
  readonly onProviderTypeChange: (value: ProviderTypeFilter) => void;
  readonly onSubmit: () => void;
  readonly onClear: () => void;
}) {
  const copy = getAdminAccountsCopy(locale);
  const viewCopy = view === 'providers' ? copy.providers : view === 'verification' ? copy.verification : view === 'seekers' ? { ...copy.users, ...copy.seekers } : copy.users;
  const isUsers = view === 'users' || view === 'seekers';
  return (
    <form className="admin-accounts__filters" role="search" aria-label={viewCopy.searchLabel} onSubmit={event => { event.preventDefault(); onSubmit(); }}>
      <div className="admin-accounts__field">
        <label htmlFor="admin-accounts-search">{viewCopy.searchLabel}</label>
        <input id="admin-accounts-search" type="search" value={searchInput} onChange={event => onSearchChange(event.target.value)} placeholder={viewCopy.searchPlaceholder} />
      </div>
      {view === 'users' ? (
        <div className="admin-accounts__field">
          <label htmlFor="admin-accounts-role">{copy.users.roleLabel}</label>
          <select id="admin-accounts-role" value={roleFilter} onChange={event => onRoleChange(event.target.value as UserRoleFilter)}>
            <option value="all">{copy.users.all}</option>
            <option value="seeker">{getAdminAccountsCopy(locale).roleLabels.seeker}</option>
            <option value="provider">{getAdminAccountsCopy(locale).roleLabels.provider}</option>
          </select>
        </div>
      ) : null}
      <div className="admin-accounts__field">
        <label htmlFor="admin-accounts-status">{viewCopy.statusLabel}</label>
        <select id="admin-accounts-status" value={statusFilter} onChange={event => onStatusChange(event.target.value as UserStatusFilter | ProviderStatusFilter)}>
          <option value="all">{viewCopy.all}</option>
          {(isUsers ? Object.entries(copy.accountStatusLabels) : Object.entries(copy.statusLabels)).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
        </select>
      </div>
      {!isUsers ? (
        <>
          <div className="admin-accounts__field">
            <label htmlFor="admin-accounts-provider-type">{viewCopy.typeLabel}</label>
            <select id="admin-accounts-provider-type" value={providerTypeFilter} onChange={event => onProviderTypeChange(event.target.value as ProviderTypeFilter)}>
              <option value="all">{viewCopy.all}</option>
              {Object.entries(copy.providerTypeLabels).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
            </select>
          </div>
        </>
      ) : null}
      <div className="admin-accounts__filter-actions">
        <Button type="submit" size="sm">{copy.common.apply}</Button>
        <Button type="button" variant="secondary" size="sm" onClick={onClear}>{copy.common.clear}</Button>
      </div>
    </form>
  );
}

function UsersTable({ data, locale, search, onPageChange, authorization, apiOrigin, onDeleted, view }: { readonly data: AdminAccountUserListData; readonly locale: SupportedLocale; readonly search: string; readonly onPageChange: (page: number) => void; readonly authorization: AdminAccountsAuthorizationSource | undefined; readonly apiOrigin: string | undefined; readonly onDeleted: () => void; readonly view: 'users' | 'seekers' }) {
  const allCopy = getAdminAccountsCopy(locale);
  const copy = view === 'seekers' ? { ...allCopy.users, ...allCopy.seekers } : allCopy.users;
  const filteredItems = data.items.filter(user => {
    const value = `${userName(user)} ${user.email ?? ''} ${user.phone ?? ''} ${user.id}`.toLocaleLowerCase(locale);
    return value.includes(search.toLocaleLowerCase(locale));
  });
  const pageCount = Math.max(1, Math.ceil(data.total / data.limit));
  return (
    <>
      <div className="admin-accounts__table-wrap">
        <table className="admin-accounts__table">
          <caption className="a11y-visually-hidden">{copy.title}</caption>
          <thead><tr><th scope="col">{copy.columns.name}</th><th scope="col">{copy.columns.type}</th><th scope="col">{copy.columns.phone}</th><th scope="col">{copy.columns.email}</th><th scope="col">{copy.columns.status}</th><th scope="col">{copy.columns.locale}</th><th scope="col">{copy.columns.updated}</th><th scope="col">{copy.columns.actions}</th></tr></thead>
          <tbody>
            {filteredItems.map(user => (
              <tr key={user.id} data-testid={`admin-user-${user.id}`}>
                <td><div className="admin-accounts__identity"><strong>{userName(user)}</strong><small>{user.id}</small></div></td>
                <td>{user.roleType === 'seeker' ? (getAdminAccountsCopy(locale).roleLabels.seeker) : (getAdminAccountsCopy(locale).roleLabels.provider)}</td>
                <td>{user.phone ?? <span className="admin-accounts__muted">—</span>}</td>
                <td>{user.email ?? <span className="admin-accounts__muted">—</span>}</td>
                <td><StatusBadge label={getAdminAccountsCopy(locale).accountStatusLabels[user.status] ?? user.status} value={user.status} /></td>
                <td>{user.locale}</td>
                <td><time dateTime={user.updatedAt}>{dateLabel(user.updatedAt, locale)}</time></td>
                <td className="admin-accounts__user-actions"><div className="admin-accounts__actions"><a href={localePath(locale, `/admin/users/${user.id}`)}>{getAdminAccountsCopy(locale).actions.view}</a><DeleteAccount user={user} locale={locale} authorization={authorization} apiOrigin={apiOrigin} onDeleted={onDeleted} /></div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {filteredItems.length === 0 ? <div className="admin-accounts__empty" data-state="empty"><h2>{copy.emptyTitle}</h2><p>{copy.emptyBody}</p></div> : null}
      <Pagination page={data.page} pageCount={pageCount} locale={locale} onPageChange={onPageChange} />
    </>
  );
}

function ProvidersTable({ data, locale, view, search, onPageChange }: { readonly data: AdminProviderListData; readonly locale: SupportedLocale; readonly view: 'providers' | 'verification'; readonly search: string; readonly onPageChange: (page: number) => void }) {
  const allCopy = getAdminAccountsCopy(locale);
  const providerCopy = allCopy.providers;
  const verificationCopy = allCopy.verification;
  const filteredItems = data.items.filter(provider => {
    const value = `${providerName(provider)} ${provider.legalBusinessName ?? ''} ${provider.tradeName ?? ''} ${provider.id}`.toLocaleLowerCase(locale);
    return value.includes(search.toLocaleLowerCase(locale));
  });
  const pageCount = Math.max(1, Math.ceil(data.total / data.limit));
  return (
    <>
      <div className="admin-accounts__table-wrap">
        <table className="admin-accounts__table">
          <caption className="a11y-visually-hidden">{view === 'providers' ? providerCopy.title : verificationCopy.title}</caption>
          {view === 'providers' ? (
            <>
              <thead><tr><th scope="col">{providerCopy.columns.name}</th><th scope="col">{providerCopy.columns.type}</th><th scope="col">{providerCopy.columns.status}</th><th scope="col">{providerCopy.columns.accountStatus}</th><th scope="col">{providerCopy.columns.company}</th><th scope="col">{providerCopy.columns.updated}</th><th scope="col">{providerCopy.columns.actions}</th></tr></thead>
              <tbody>{filteredItems.map(provider => <ProviderRow key={provider.id} provider={provider} locale={locale} />)}</tbody>
            </>
          ) : (
            <>
              <thead><tr><th scope="col">{verificationCopy.columns.name}</th><th scope="col">{verificationCopy.columns.type}</th><th scope="col">{verificationCopy.columns.status}</th><th scope="col">{verificationCopy.columns.submitted}</th><th scope="col">{verificationCopy.columns.updated}</th><th scope="col">{verificationCopy.columns.actions}</th></tr></thead>
              <tbody>{filteredItems.map(provider => <VerificationRow key={provider.id} provider={provider} locale={locale} />)}</tbody>
            </>
          )}
        </table>
      </div>
      {filteredItems.length === 0 ? <div className="admin-accounts__empty" data-state="empty"><h2>{view === 'providers' ? providerCopy.emptyTitle : verificationCopy.emptyTitle}</h2><p>{view === 'providers' ? providerCopy.emptyBody : verificationCopy.emptyBody}</p></div> : null}
      <Pagination page={data.page} pageCount={pageCount} locale={locale} onPageChange={onPageChange} />
      <span className="a11y-visually-hidden">{allCopy.providers.totalLabel}: {data.total}</span>
    </>
  );
}

function ProviderRow({ provider, locale }: { readonly provider: AdminProviderData; readonly locale: SupportedLocale }) {
  const copy = getAdminAccountsCopy(locale);
  return (
    <tr data-testid={`admin-provider-${provider.id}`}>
      <td><div className="admin-accounts__identity"><strong>{providerName(provider)}</strong><small>{provider.id}</small></div></td>
      <td>{copy.providerTypeLabels[provider.providerType] ?? provider.providerType}</td>
      <td><StatusBadge label={copy.statusLabels[provider.applicationStatus] ?? provider.applicationStatus} value={provider.applicationStatus} /></td>
      <td><StatusBadge label={copy.accountStatusLabels[provider.accountStatus] ?? provider.accountStatus} value={provider.accountStatus} /></td>
      <td>{provider.legalBusinessName ?? provider.tradeName ?? provider.brandName ?? <span className="admin-accounts__muted">—</span>}</td>
      <td><time dateTime={provider.updatedAt}>{dateLabel(provider.updatedAt, locale)}</time></td>
      <td><div className="admin-accounts__actions"><a href={localePath(locale, `/admin/providers/${provider.id}`)}>{copy.actions.view}</a></div></td>
    </tr>
  );
}

function VerificationRow({ provider, locale }: { readonly provider: AdminProviderData; readonly locale: SupportedLocale }) {
  const copy = getAdminAccountsCopy(locale);
  return (
    <tr data-testid={`admin-verification-${provider.id}`}>
      <td><div className="admin-accounts__identity"><strong>{providerName(provider)}</strong><small>{provider.id}</small></div></td>
      <td>{copy.providerTypeLabels[provider.providerType] ?? provider.providerType}</td>
      <td><StatusBadge label={copy.statusLabels[provider.applicationStatus] ?? provider.applicationStatus} value={provider.applicationStatus} /></td>
      <td>{dateLabel(provider.submittedAt, locale)}</td>
      <td><time dateTime={provider.updatedAt}>{dateLabel(provider.updatedAt, locale)}</time></td>
      <td><div className="admin-accounts__actions"><a href={localePath(locale, `/admin/providers/${provider.id}`)}>{copy.actions.view}</a></div></td>
    </tr>
  );
}

function Pagination({ page, pageCount, locale, onPageChange }: { readonly page: number; readonly pageCount: number; readonly locale: SupportedLocale; readonly onPageChange: (page: number) => void }) {
  if (pageCount <= 1) return null;
  const previous = getAdminAccountsCopy(locale).common.previous;
  const next = getAdminAccountsCopy(locale).common.next;
  return <nav className="admin-accounts__pagination" aria-label={getAdminAccountsCopy(locale).common.pagination}><button type="button" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>{previous}</button><span>{page} / {pageCount}</span><button type="button" disabled={page >= pageCount} onClick={() => onPageChange(page + 1)}>{next}</button></nav>;
}

function ListContent({
  authorization, apiOrigin, onDeleted,
  view,
  locale,
  data,
  search,
  onPageChange,
  searchInput,
  roleFilter,
  statusFilter,
  providerTypeFilter,
  onSearchChange,
  onRoleChange,
  onStatusChange,
  onProviderTypeChange,
  onSubmit,
  onClear
}: {
  readonly authorization: AdminAccountsAuthorizationSource | undefined;
  readonly apiOrigin: string | undefined;
  readonly onDeleted: () => void;
  readonly view: AdminAccountsView;
  readonly locale: SupportedLocale;
  readonly data: AdminAccountUserListData | AdminProviderListData;
  readonly search: string;
  readonly onPageChange: (page: number) => void;
  readonly searchInput: string;
  readonly roleFilter: UserRoleFilter;
  readonly statusFilter: UserStatusFilter | ProviderStatusFilter;
  readonly providerTypeFilter: ProviderTypeFilter;
  readonly onSearchChange: (value: string) => void;
  readonly onRoleChange: (value: UserRoleFilter) => void;
  readonly onStatusChange: (value: UserStatusFilter | ProviderStatusFilter) => void;
  readonly onProviderTypeChange: (value: ProviderTypeFilter) => void;
  readonly onSubmit: () => void;
  readonly onClear: () => void;
}) {
  const copy = getAdminAccountsCopy(locale);
  const viewCopy = view === 'providers' ? copy.providers : view === 'verification' ? copy.verification : view === 'seekers' ? { ...copy.users, ...copy.seekers } : copy.users;
  const headingLinks: ReadonlyArray<readonly [string, string]> = [
    [copy.common.addUser, '/admin/admin-users/new'],
    [copy.users.title, '/admin/users'],
    [copy.common.seekers, '/admin/property-seekers'],
    [copy.common.propertyProviders, '/admin/providers']
  ];
  return (
    <main className="admin-accounts__main" aria-labelledby="admin-accounts-title">
      <div className="admin-accounts__heading">
        <div>
          <p className="admin-accounts__eyebrow">{viewCopy.eyebrow}</p>
          <h1 id="admin-accounts-title">{viewCopy.title}</h1>
          <p className="admin-accounts__description">{viewCopy.description}</p>
        </div>
        <nav className="admin-accounts__heading-actions" aria-label={copy.common.headingActionsLabel}>
          {headingLinks.filter(([, path]) => path !== (view === 'seekers' ? '/admin/property-seekers' : view === 'users' ? '/admin/users' : view === 'providers' ? '/admin/providers' : '/admin/verification')).map(([label, path], index) => <a className={index === 0 ? 'admin-accounts__primary-link' : undefined} href={localePath(locale, path)} key={path}>{label}</a>)}
        </nav>
      </div>
      <AccountMetricStrip view={view} data={data} locale={locale} />
      <AccountFilterStrips view={view} locale={locale} statusFilter={statusFilter} providerTypeFilter={providerTypeFilter} onStatusChange={onStatusChange} onProviderTypeChange={onProviderTypeChange} />
      <FilterBar locale={locale} view={view} searchInput={searchInput} roleFilter={roleFilter} statusFilter={statusFilter} providerTypeFilter={providerTypeFilter} onSearchChange={onSearchChange} onRoleChange={onRoleChange} onStatusChange={onStatusChange} onProviderTypeChange={onProviderTypeChange} onSubmit={onSubmit} onClear={onClear} />
      <section className="admin-accounts__panel" aria-labelledby="admin-accounts-list-title">
        <h2 id="admin-accounts-list-title" className="a11y-visually-hidden">{viewCopy.title}</h2>
        {view === 'users' || view === 'seekers' ? <UsersTable view={view} data={data as AdminAccountUserListData} locale={locale} search={search} onPageChange={onPageChange} authorization={authorization} apiOrigin={apiOrigin} onDeleted={onDeleted} /> : <ProvidersTable data={data as AdminProviderListData} locale={locale} view={view} search={search} onPageChange={onPageChange} />}
      </section>
    </main>
  );
}

function DetailFields({ fields }: { readonly fields: ReadonlyArray<readonly [string, string]> }) {
  return <dl className="admin-accounts__detail-grid">{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><bdi dir={value.startsWith('+') || value.includes('@') ? 'ltr' : undefined}>{value}</bdi></dd></div>)}</dl>;
}

function UserDetail({ user, locale, onBack }: { readonly user: AdminAccountUserData; readonly locale: SupportedLocale; readonly onBack: string }) {
  const copy = getAdminAccountsCopy(locale);
  return (
    <main className="admin-accounts__main admin-accounts__detail" aria-labelledby="admin-account-detail-title">
      <a className="admin-accounts__back" href={onBack}>{copy.actions.back}</a>
      <section className="admin-accounts__detail-card">
        <p className="admin-accounts__eyebrow">{copy.users.eyebrow}</p>
        <h1 id="admin-account-detail-title">{userName(user)}</h1>
        <DetailFields fields={[
          [copy.users.columns.type, user.roleType === 'seeker' ? (getAdminAccountsCopy(locale).roleLabels.seeker) : (getAdminAccountsCopy(locale).roleLabels.provider)],
          [copy.users.columns.status, copy.accountStatusLabels[user.status] ?? user.status],
          [copy.users.columns.phone, user.phone ?? '—'],
          [copy.users.columns.email, user.email ?? '—'],
          [copy.users.columns.locale, user.locale],
          [copy.users.columns.updated, dateLabel(user.updatedAt, locale)]
        ]} />
      </section>
    </main>
  );
}

function DocumentRow({ document, locale, onOpen, opening }: { readonly document: AdminProviderDocumentData; readonly locale: SupportedLocale; readonly onOpen: (documentId: string) => void; readonly opening: boolean }) {
  const copy = getAdminAccountsCopy(locale);
  const canOpen = document.active && document.securityState === 'clean';
  return (
    <tr data-testid={`admin-document-${document.id}`}>
      <td><div className="admin-accounts__identity"><strong>{copy.documentCategoryLabels[document.category] ?? document.category}</strong><small>{document.originalFilename}</small></div></td>
      <td>{document.detectedMime}</td>
      <td>{new Intl.NumberFormat(locale).format(document.byteSize)} B</td>
      <td><StatusBadge label={copy.securityStateLabels[document.securityState] ?? document.securityState} value={document.securityState} /></td>
      <td><StatusBadge label={copy.reviewStateLabels[document.reviewState] ?? document.reviewState} value={document.reviewState} /></td>
      <td><time dateTime={document.uploadedAt}>{dateLabel(document.uploadedAt, locale)}</time></td>
      <td><Button type="button" size="sm" variant="secondary" disabled={!canOpen || opening} onClick={() => onOpen(document.id)}>{opening ? copy.actions.loadingDocument : canOpen ? copy.actions.openDocument : copy.actions.unavailableDocument}</Button></td>
    </tr>
  );
}

function ProviderDetail({ provider, locale, authClient, apiOrigin, onBack, onOpenDocument, openingDocumentId, documentError, reviewReason, onReviewReasonChange, onReview, reviewingAction, reviewFeedback }: { readonly provider: AdminProviderData; readonly locale: SupportedLocale; readonly authClient?: AdminAccountsAuthorizationSource | undefined; readonly apiOrigin?: string | undefined; readonly onBack: string; readonly onOpenDocument: (documentId: string) => void; readonly openingDocumentId: string | undefined; readonly documentError: string | undefined; readonly reviewReason: string; readonly onReviewReasonChange: (value: string) => void; readonly onReview: (action: ProviderReviewAction) => void; readonly reviewingAction: ProviderReviewAction | undefined; readonly reviewFeedback: { readonly tone: 'success' | 'error'; readonly message: string } | undefined }) {
  useAdminAttentionRead('verification', provider.id);
  const copy = getAdminAccountsCopy(locale);
  const reviewLabels: Readonly<Record<ProviderReviewAction, string>> = { verify: copy.actions.verify, reject: copy.actions.reject, needs_information: copy.actions.needsInformation, suspend: copy.actions.suspend };
  const validReason = reviewReason.trim().length >= 3;
  return (
    <main className="admin-accounts__main admin-accounts__detail" aria-labelledby="admin-provider-detail-title">
      <a className="admin-accounts__back" href={onBack}>{copy.actions.back}</a>
      <section className="admin-accounts__detail-card">
        <p className="admin-accounts__eyebrow">{copy.providers.eyebrow}</p>
        <h1 id="admin-provider-detail-title">{providerName(provider)}</h1>
        <DetailFields fields={[
          [copy.providers.columns.type, copy.providerTypeLabels[provider.providerType] ?? provider.providerType],
          [copy.providers.columns.status, copy.statusLabels[provider.applicationStatus] ?? provider.applicationStatus],
          [copy.providers.columns.accountStatus, copy.accountStatusLabels[provider.accountStatus] ?? provider.accountStatus],
          [copy.providers.columns.company, provider.legalBusinessName ?? provider.tradeName ?? provider.brandName ?? '—'],
          [copy.users.columns.email, provider.email ?? '—'],
          [copy.users.columns.phone, provider.phone ?? '—'],
          [copy.users.columns.updated, dateLabel(provider.updatedAt, locale)]
        ]} />
        {provider.companyImageUrl ? <div><h2>{locale === 'ar' ? 'صورة الشركة المرسلة مع الطلب' : 'Company image submitted with application'}</h2><CompanyPhoto imageUrl={provider.companyImageUrl} owner={false} authorization={authClient} apiOrigin={apiOrigin} alt={provider.brandName ?? provider.displayName ?? ''} /></div> : null}
        {provider.companyLogoUrl ? <div><h2>{locale === 'ar' ? 'لوجو الشركة المرسل مع الطلب' : 'Company logo submitted with application'}</h2><CompanyPhoto imageUrl={provider.companyLogoUrl} owner={false} authorization={authClient} apiOrigin={apiOrigin} alt={locale === 'ar' ? 'لوجو الشركة' : 'Company logo'} /></div> : null}
        {provider.reviewReason !== undefined ? <p className="admin-accounts__muted">{provider.reviewReason}</p> : null}
      </section>
      <section className="admin-accounts__detail-card" aria-labelledby="admin-provider-documents-title">
        <h2 id="admin-provider-documents-title">{copy.documents.title}</h2>
        {provider.documents.length === 0 ? <p className="admin-accounts__muted">{copy.documents.empty}</p> : (
          <div className="admin-accounts__documents">
            <table className="admin-accounts__table"><caption className="a11y-visually-hidden">{copy.documents.title}</caption><thead><tr><th scope="col">{copy.documents.document}</th><th scope="col">{copy.documents.mime}</th><th scope="col">{copy.documents.size}</th><th scope="col">{copy.documents.securityState}</th><th scope="col">{copy.documents.reviewState}</th><th scope="col">{copy.documents.uploaded}</th><th scope="col">{copy.documents.action}</th></tr></thead><tbody>{provider.documents.map(document => <DocumentRow key={document.id} document={document} locale={locale} onOpen={onOpenDocument} opening={openingDocumentId === document.id} />)}</tbody></table>
          </div>
        )}
        {documentError !== undefined ? <p className="admin-accounts__document-error" role="alert">{documentError}</p> : null}
      </section>
      {provider.availableActions.length > 0 ? (
        <section className="admin-accounts__detail-card admin-account-reports" aria-labelledby="admin-provider-review-title">
          <h2 id="admin-provider-review-title">{copy.actions.reviewHeading}</h2><a href={`/admin/users/${provider.userId}?lang=${locale}`}>{locale === 'ar' ? 'إدارة الحساب وإرسال إشعار' : 'Manage account and send a notification'}</a>
          <label className="admin-account-reports__reason-label" htmlFor="admin-provider-review-reason">
            <span>{copy.actions.reviewReason}</span>
            <textarea id="admin-provider-review-reason" value={reviewReason} onChange={event => onReviewReasonChange(event.currentTarget.value)} placeholder={copy.actions.reviewReasonPlaceholder} minLength={3} maxLength={1000} rows={4} disabled={reviewingAction !== undefined} />
          </label>
          {!validReason && reviewReason.length > 0 ? <p className="admin-accounts__document-error" role="alert">{copy.actions.reviewReasonRequired}</p> : null}
          <div className="admin-accounts__actions">
            {provider.availableActions.map(action => <Button key={action} type="button" variant={action === 'verify' ? 'success' : action === 'needs_information' ? 'secondary' : 'danger'} disabled={!validReason || reviewingAction !== undefined} loading={reviewingAction === action} onClick={() => onReview(action)}>{reviewLabels[action]}</Button>)}
          </div>
          {reviewFeedback !== undefined ? <Toast open tone={reviewFeedback.tone} title={reviewFeedback.tone === 'success' ? (locale === 'ar' ? 'تم حفظ المراجعة' : 'Review saved') : (locale === 'ar' ? 'تعذر حفظ المراجعة' : 'Review could not be saved')} message={reviewFeedback.message} /> : null}
        </section>
      ) : null}
    </main>
  );
}

export function AdminAccounts({ locale, session, view, detailId, authClient, apiOrigin, initialListData, initialUserData, initialProviderData, initialState = 'loading', loadUsers, loadUser, loadProviders, loadProvider, loadDocumentAccess, reviewProvider }: AdminAccountsProps) {
  const copy = getAdminAccountsCopy(locale);
  const [state, setState] = useState<AdminAccountsState>(initialState);
  const [listData, setListData] = useState<AdminAccountUserListData | AdminProviderListData | undefined>(initialListData);
  const [userData, setUserData] = useState<AdminAccountUserData | undefined>(initialUserData);
  const [providerData, setProviderData] = useState<AdminProviderData | undefined>(initialProviderData);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<UserRoleFilter>('all');
  const [userStatusFilter, setUserStatusFilter] = useState<UserStatusFilter>('all');
  const [providerStatusFilter, setProviderStatusFilter] = useState<ProviderStatusFilter>('all');
  const [providerTypeFilter, setProviderTypeFilter] = useState<ProviderTypeFilter>('all');
  const [attempt, setAttempt] = useState(0);
  const [accountDeleted, setAccountDeleted] = useState(false);
  const [openingDocumentId, setOpeningDocumentId] = useState<string>();
  const [documentError, setDocumentError] = useState<string>();
  const [reviewReason, setReviewReason] = useState('');
  const [reviewingAction, setReviewingAction] = useState<ProviderReviewAction>();
  const [reviewFeedback, setReviewFeedback] = useState<{ tone: 'success' | 'error'; message: string }>();
  const isDetail = detailId !== undefined;
  const isUserView = view === 'users' || view === 'seekers';
  const isProviderView = view === 'providers' || view === 'verification';
  const userQuery = useMemo<AdminAccountUserListQuery>(() => ({
    page,
    limit: 20,
    ...(view === 'seekers' ? { roleType: 'seeker' as const } : roleFilter === 'all' ? {} : { roleType: roleFilter }),
    ...(userStatusFilter === 'all' || isProviderView ? {} : { status: userStatusFilter })
  }), [isProviderView, page, roleFilter, userStatusFilter, view]);
  const providerQuery = useMemo<AdminProviderListQuery>(() => ({
    page,
    limit: 20,
    ...(providerStatusFilter === 'all' || isUserView ? {} : { status: providerStatusFilter }),
    ...(providerTypeFilter === 'all' || isUserView ? {} : { providerType: providerTypeFilter })
  }), [isUserView, page, providerStatusFilter, providerTypeFilter]);
  const usersLoader = useMemo(() => loadUsers ?? createAdminUsersLoader({ apiOrigin, authorization: authClient }), [apiOrigin, authClient, loadUsers]);
  const userLoader = useMemo(() => loadUser ?? createAdminUserLoader({ apiOrigin, authorization: authClient }), [apiOrigin, authClient, loadUser]);
  const providersLoader = useMemo(() => loadProviders ?? createAdminProvidersLoader({ apiOrigin, authorization: authClient }), [apiOrigin, authClient, loadProviders]);
  const providerLoader = useMemo(() => loadProvider ?? createAdminProviderLoader({ apiOrigin, authorization: authClient }), [apiOrigin, authClient, loadProvider]);
  const documentAccessLoader = useMemo(() => loadDocumentAccess ?? createAdminDocumentAccessLoader({ apiOrigin, authorization: authClient }), [apiOrigin, authClient, loadDocumentAccess]);
  const providerReviewer = useMemo(() => reviewProvider ?? createAdminProviderReviewer({ apiOrigin, authorization: authClient }), [apiOrigin, authClient, reviewProvider]);
  const activePath = view === 'seekers' ? '/admin/property-seekers' : isUserView ? '/admin/users' : '/admin/providers';
  const backPath = localePath(locale, view === 'seekers' ? '/admin/property-seekers' : view === 'verification' ? '/admin/verification' : activePath);
  const sessionRole = session.status === 'authenticated' ? session.role : undefined;

  useEffect(() => {
    if (session.status !== 'authenticated' || sessionRole !== 'admin') {
      setState('permission');
      return undefined;
    }
    if (isDetail && ((isUserView && initialUserData !== undefined) || (isProviderView && initialProviderData !== undefined)) && attempt === 0) {
      setState('success');
      return undefined;
    }
    if (!isDetail && initialListData !== undefined && page === 1 && attempt === 0 && search === '' && roleFilter === 'all' && userStatusFilter === 'all' && providerStatusFilter === 'all' && providerTypeFilter === 'all') {
      setListData(initialListData);
      setState(initialListData.items.length === 0 ? 'empty' : 'success');
      return undefined;
    }
    const controller = new AbortController();
    setState('loading');
    if (isDetail && detailId !== undefined) {
      const detailLoader = isUserView ? userLoader : providerLoader;
      void detailLoader(detailId, controller.signal).then(nextData => {
        if (controller.signal.aborted) return;
        if (isUserView) setUserData(nextData as AdminAccountUserData);
        else setProviderData(nextData as AdminProviderData);
        setState('success');
      }).catch(error => { if (!controller.signal.aborted) setState(stateForError(error, true)); });
    } else if (isUserView) {
      void usersLoader(userQuery, controller.signal).then(nextData => {
        if (controller.signal.aborted) return;
        setListData(nextData);
        setState(nextData.items.length === 0 ? 'empty' : 'success');
      }).catch(error => { if (!controller.signal.aborted) setState(stateForError(error, false)); });
    } else {
      void providersLoader(providerQuery, controller.signal).then(nextData => {
        if (controller.signal.aborted) return;
        setListData(nextData);
        setState(nextData.items.length === 0 ? 'empty' : 'success');
      }).catch(error => { if (!controller.signal.aborted) setState(stateForError(error, false)); });
    }
    return () => controller.abort();
  }, [attempt, detailId, initialListData, initialProviderData, initialUserData, isDetail, isProviderView, isUserView, page, providerLoader, providerQuery, providerStatusFilter, providerTypeFilter, roleFilter, search, session.status, sessionRole, userLoader, userQuery, userStatusFilter, usersLoader, providersLoader]);

  async function openDocument(documentId: string): Promise<void> {
    setOpeningDocumentId(documentId);
    setDocumentError(undefined);
    try {
      const result = await documentAccessLoader(documentId, 'document_review');
      if (typeof window !== 'undefined') window.open(result.url, '_blank', 'noopener,noreferrer');
    } catch (error) {
      setDocumentError(error instanceof ApiClientError && error.status === 403 ? copy.states.permission.body : copy.states.error.body);
    } finally {
      setOpeningDocumentId(undefined);
    }
  }

  async function reviewApplication(action: ProviderReviewAction): Promise<void> {
    if (providerData === undefined || reviewReason.trim().length < 3) {
      setReviewFeedback({ tone: 'error', message: copy.actions.reviewReasonRequired });
      return;
    }
    setReviewingAction(action);
    setReviewFeedback(undefined);
    try {
      await providerReviewer(providerData.id, { action, reason: reviewReason.trim() });
      const refreshed = await providerLoader(providerData.id);
      setProviderData(refreshed);
      setReviewReason('');
      setReviewFeedback({ tone: 'success', message: copy.actions.reviewSaved });
    } catch (error) {
      setReviewFeedback({ tone: 'error', message: error instanceof ApiClientError && (error.status === 401 || error.status === 403) ? copy.states.permission.body : copy.states.error.body });
    } finally {
      setReviewingAction(undefined);
    }
  }

  const path = typeof window === 'undefined' ? activePath : new URL(window.location.href).pathname.replace(/\/+$/u, '') || '/';
  return (
    <section className="admin-dashboard admin-accounts" data-screen-id={view === 'users' ? 'ADM-02' : view === 'seekers' ? 'ADM-03' : view === 'providers' ? 'ADM-04' : 'ADM-05'} data-route={path} data-device-scope="desktop" data-admin-accounts-state={state}>
      <AdminNavigation locale={locale} activePath={activePath} />
      <div className="admin-dashboard__content">
        {accountDeleted || (!isDetail && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('deleted') === '1') ? <p role="status">{locale === 'ar' ? 'تم حذف الحساب وإلغاء وصوله.' : 'Account deleted and access revoked.'}</p> : null}
        {state === 'loading' || state === 'retry' || state === 'error' || state === 'permission' ? <StatePanel state={state} locale={locale} detail={detailId !== undefined} onRetry={() => setAttempt(value => value + 1)} /> : null}
        {state === 'not_found' ? <section className="admin-accounts__state" data-state="not_found" role="alert"><StateMessage state="error" title={copy.states.not_found.title} message={copy.states.not_found.body} /><a className="admin-accounts__back" href={backPath}>{copy.actions.back}</a></section> : null}
        {state === 'success' && isDetail && isUserView && userData !== undefined ? <><UserDetail user={userData} locale={locale} onBack={backPath} /><AccountActions user={userData} locale={locale} authorization={authClient} apiOrigin={apiOrigin} onChanged={() => { void userLoader(userData.id).then(setUserData); }} /></> : null}
        {state === 'success' && isDetail && isProviderView && providerData !== undefined ? <ProviderDetail provider={providerData} locale={locale} authClient={authClient} apiOrigin={apiOrigin} onBack={backPath} onOpenDocument={documentId => { void openDocument(documentId); }} openingDocumentId={openingDocumentId} documentError={documentError} reviewReason={reviewReason} onReviewReasonChange={setReviewReason} onReview={action => { void reviewApplication(action); }} reviewingAction={reviewingAction} reviewFeedback={reviewFeedback} /> : null}
        {state === 'success' && isDetail && isProviderView && providerData ? <CompanyEditor providerId={providerData.userId} directory={providerData.providerType === 'developer_company'} locale={locale} authorization={authClient} apiOrigin={apiOrigin} /> : null}
        {(state === 'success' || state === 'empty') && isProviderView ? <ProviderSubscriptionGuide locale={locale} providerType={isDetail ? providerData?.providerType : undefined} providerId={isDetail ? providerData?.id : undefined} /> : null}
        {state === 'success' && isDetail && isProviderView && providerData ? <OfficeIdentitySubscription providerId={providerData.id} locale={locale} authorization={authClient} apiOrigin={apiOrigin} /> : null}
        {(state === 'success' || state === 'empty' || state === 'loading') && !isDetail && listData !== undefined ? <ListContent authorization={authClient} apiOrigin={apiOrigin} onDeleted={() => { setAccountDeleted(true); if (listData.items.length === 1) setPage(value => Math.max(1, value - 1)); setAttempt(value => value + 1); }} view={view} locale={locale} data={listData} search={search} onPageChange={setPage} searchInput={searchInput} roleFilter={roleFilter} statusFilter={isUserView ? userStatusFilter : providerStatusFilter} providerTypeFilter={providerTypeFilter} onSearchChange={setSearchInput} onRoleChange={value => { setRoleFilter(value); setPage(1); }} onStatusChange={value => { if (isUserView) setUserStatusFilter(value as UserStatusFilter); else setProviderStatusFilter(value as ProviderStatusFilter); setPage(1); }} onProviderTypeChange={value => { setProviderTypeFilter(value); setPage(1); }} onSubmit={() => { setSearch(searchInput.trim()); setPage(1); setAttempt(value => value + 1); }} onClear={() => { setSearchInput(''); setSearch(''); setRoleFilter('all'); setUserStatusFilter('all'); setProviderStatusFilter('all'); setProviderTypeFilter('all'); setPage(1); setAttempt(value => value + 1); }} /> : null}
      </div>
    </section>
  );
}
