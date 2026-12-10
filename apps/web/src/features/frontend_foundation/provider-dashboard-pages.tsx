import { ProviderAdvertising, ProviderCommission, ProviderCustomerRequests, ProviderNotifications, ProviderOverview, ProviderProperties, ProviderProjects, ProviderSettings, ProviderViewings } from '../provider/index.ts';
import { ProviderPropertyAdvancedWizard, ProviderPropertyCompletionWizard, ProviderPropertyStatePage, ProviderPropertyWizard, type ProviderPropertyAdvancedStep, type ProviderPropertyCompletionStep, type ProviderPropertyStateRoute } from '../provider_property/index.ts';
import { NotFoundPage } from '../routing/index.ts';
import type { DashboardPageProps } from './app.tsx';

export default function ProviderDashboard({ url, locale, copy, session, authClient, authSnapshot }: DashboardPageProps) {
  const routeUrl = new URL(url, 'http://sadat.local');
  const pathname = routeUrl.pathname.replace(/\/+$/u, '') || '/';
  const isProviderOverview = pathname === '/provider';
  const isProviderProperties = pathname === '/provider/properties';
  const isProviderProjects = pathname === '/provider/projects';
  const isProviderCustomerRequests = pathname === '/provider/customer-requests';
  const isProviderViewings = pathname === '/provider/viewings';
  const providerAdvertisingMatch = pathname.match(/^\/provider\/ads(?:\/([a-f0-9]{24}))?$/u);
  const isProviderAdvertising = providerAdvertisingMatch !== null;
  const isProviderCommission = pathname === '/provider/commission';
  const isProviderNotifications = pathname === '/provider/notifications';
  const isProviderSettings = pathname === '/provider/settings';
  const providerPropertyBasicMatch = pathname.match(/^\/provider\/properties\/(?:new\/basic|([a-f0-9]{24})\/basic)$/u);
  const providerPropertyLocationMatch = pathname.match(/^\/provider\/properties\/([a-f0-9]{24})\/location$/u);
  const providerPropertyAdvancedMatch = pathname.match(/^\/provider\/properties\/([a-f0-9]{24})\/(details|price-payment|features(?:-services)?)$/u);
  const providerPropertyCompletionMatch = pathname.match(/^\/provider\/properties\/([a-f0-9]{24})\/(media|contact|review)$/u);
  const providerPropertyStateMatch = pathname.match(/^\/provider\/properties\/([a-f0-9]{24})(?:\/(submitted|rejected|published))?$/u);
  const isProviderPropertyState = providerPropertyStateMatch !== null;
  const isProviderPropertyWizard = providerPropertyBasicMatch !== null || providerPropertyLocationMatch !== null || providerPropertyAdvancedMatch !== null || providerPropertyCompletionMatch !== null || isProviderPropertyState;
  const providerPropertyWizardStep = providerPropertyLocationMatch === null ? 'basic' as const : 'location' as const;
  const providerPropertyAdvancedStep = providerPropertyAdvancedMatch?.[2] === 'features' ? 'features-services' : providerPropertyAdvancedMatch?.[2] as ProviderPropertyAdvancedStep | undefined;
  const providerPropertyCompletionStep = providerPropertyCompletionMatch?.[2] as ProviderPropertyCompletionStep | undefined;
  const providerPropertyStateRoute = providerPropertyStateMatch ? (providerPropertyStateMatch[2] ?? 'published') as ProviderPropertyStateRoute : undefined;
  const providerPropertyWizardId = providerPropertyStateMatch?.[1] ?? providerPropertyCompletionMatch?.[1] ?? providerPropertyAdvancedMatch?.[1] ?? providerPropertyLocationMatch?.[1] ?? providerPropertyBasicMatch?.[1];
  const providerSettingsTab = routeUrl.searchParams.get('tab') === 'contact' ? 'contact' : routeUrl.searchParams.get('tab') === 'security' ? 'security' : 'account';
  const providerAwaitingActivation = authSnapshot?.status === 'authenticated' && authSnapshot.user?.roleType === 'provider'
    && authSnapshot.user.status !== 'verified' && !isProviderSettings && !isProviderNotifications;

  return isProviderOverview || providerAwaitingActivation ? (
    <ProviderOverview locale={locale} session={session} authClient={authClient} />
  ) : isProviderProperties ? (
    <ProviderProperties locale={locale} session={session} authClient={authClient} />
  ) : isProviderProjects ? (
    <ProviderProjects locale={locale} session={session} authClient={authClient} />
  ) : isProviderCustomerRequests ? (
    <ProviderCustomerRequests locale={locale} session={session} authClient={authClient} />
  ) : isProviderViewings ? (
    <ProviderViewings locale={locale} session={session} authClient={authClient} />
  ) : isProviderAdvertising ? (
    <ProviderAdvertising locale={locale} session={session} authClient={authClient} requestId={providerAdvertisingMatch?.[1]} />
  ) : isProviderCommission ? (
    <ProviderCommission locale={locale} session={session} authClient={authClient} />
  ) : isProviderNotifications ? (
    <ProviderNotifications locale={locale} session={session} authClient={authClient} />
  ) : isProviderSettings ? (
    <ProviderSettings locale={locale} session={session} authClient={authClient} tab={providerSettingsTab} />
  ) : isProviderPropertyState && providerPropertyStateRoute !== undefined ? (
    <ProviderPropertyStatePage locale={locale} session={session} authClient={authClient} route={providerPropertyStateRoute} propertyId={providerPropertyWizardId!} />
  ) : isProviderPropertyWizard ? (
    providerPropertyCompletionStep !== undefined
      ? <ProviderPropertyCompletionWizard locale={locale} session={session} authClient={authClient} step={providerPropertyCompletionStep} propertyId={providerPropertyWizardId!} />
      : providerPropertyAdvancedStep !== undefined
      ? <ProviderPropertyAdvancedWizard locale={locale} session={session} authClient={authClient} step={providerPropertyAdvancedStep} propertyId={providerPropertyWizardId!} />
      : <ProviderPropertyWizard initialProjectId={routeUrl.searchParams.get('projectId') ?? undefined} locale={locale} session={session} authClient={authClient} step={providerPropertyWizardStep} propertyId={providerPropertyWizardId} />
  ) : <NotFoundPage copy={copy} url={url} />;
}
