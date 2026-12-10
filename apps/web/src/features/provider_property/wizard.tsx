import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction, type FormEvent } from 'react';
import type { AuthSnapshot } from '../auth/index.ts';
import { ApiClientError } from '../contracts/index.ts';
import { Button, Input, StateMessage } from '../design_system/index.ts';
import type { RouteSession } from '../routing/index.ts';
import { ProviderNavigation, type ProviderAuthorizationSource } from '../provider/index.ts';
import { propertyCoreStepSchema, propertyCreateSchema, propertyLocationStepSchema, propertyMapUrlSchema, type PropertyCoreStep, type PropertyData, type PropertyLocationStep, type SupportedLocale } from '@sadat-real-estate/contracts';
import {
  createProviderProperty,
  loadProviderPropertyLocations,
  loadProviderProperty,
  loadProviderPropertyParentOptions,
  saveProviderPropertyStep,
  resolveProviderPropertyMapCoordinates,
  type ProviderPropertyCreate,
  type ProviderPropertyLocationOption,
  type ProviderPropertyParentsLoader,
  type ProviderPropertyStep,
  type ProviderPropertyStepInput
} from './data.ts';
import { getProviderPropertyCopy, type ProviderPropertyCopy, type ProviderPropertyWizardState } from './copy.ts';
import { getProviderPropertyRailLabels, PROVIDER_PROPERTY_RAIL_STEPS } from './steps.ts';
import './styles.css';
import { filterProviderLocations } from './location-search.ts';
import { coordinatesFromPropertyMapUrl } from '@sadat-real-estate/contracts';
import { PropertyProjectPicker } from './project-picker.tsx';
import { loadProviderProjects, type ProviderProjectsLoader } from '../provider/projects-data.ts';
import { ParentPropertyPicker } from './parent-picker.tsx';

type MapCoordinates = { latitude: number; longitude: number } | null;
type MapCoordinatesAction = (mapUrl: string, signal: AbortSignal) => Promise<MapCoordinates>;

export interface ProviderPropertyAuthClient extends ProviderAuthorizationSource {
  readonly getSnapshot: () => AuthSnapshot;
}

export type ProviderPropertyLoadAction = (propertyId: string) => Promise<PropertyData>;
export type ProviderPropertyCreateAction = (input: ProviderPropertyCreate) => Promise<PropertyData>;
export type ProviderPropertySaveAction = (propertyId: string, step: ProviderPropertyStep, input: ProviderPropertyStepInput) => Promise<PropertyData>;
export type ProviderPropertyLocationsLoadAction = (signal?: AbortSignal) => Promise<readonly ProviderPropertyLocationOption[]>;

export interface ProviderPropertyWizardProps {
  readonly locale: SupportedLocale;
  readonly session: RouteSession;
  readonly step: ProviderPropertyStep;
  readonly propertyId?: string | undefined;
  readonly initialProjectId?: string | undefined;
  readonly authClient?: ProviderPropertyAuthClient | undefined;
  readonly apiOrigin?: string | undefined;
  readonly initialData?: PropertyData | undefined;
  readonly initialState?: 'loading' | 'retry' | undefined;
  readonly load?: ProviderPropertyLoadAction | undefined;
  readonly create?: ProviderPropertyCreateAction | undefined;
  readonly save?: ProviderPropertySaveAction | undefined;
  readonly loadLocations?: ProviderPropertyLocationsLoadAction | undefined;
  readonly resolveMapCoordinates?: MapCoordinatesAction | undefined;
  readonly loadParents?: ProviderPropertyParentsLoader | undefined;
  readonly loadProjects?: ProviderProjectsLoader | undefined;
}

interface BasicForm {
  readonly name: Record<SupportedLocale, string>;
  readonly slug: string;
  readonly kind: PropertyData['kind'];
  readonly transactionType: PropertyData['transactionType'];
  readonly projectId: string;
  readonly parentPropertyId: string;
  readonly reason: string;
}

interface LocationForm {
  readonly locationId: string;
  readonly mapUrl: string;
  readonly latitude: string;
  readonly longitude: string;
  readonly reason: string;
}

type MutationState = 'idle' | 'saving' | 'success' | 'error' | 'permission';
type BasicValidationField = keyof ProviderPropertyCopy['wizard']['validationMessages'];

const basicFieldIds: Partial<Record<BasicValidationField, string>> = { name: 'name', slug: 'slug', sourceType: 'source-type', organizationId: 'organization', projectId: 'project', parentPropertyId: 'parent', reason: 'reason' };
function focusBasicField(field: BasicValidationField) {
  document.getElementById(`provider-property-${basicFieldIds[field]}`)?.focus();
}

const LOCALES: readonly SupportedLocale[] = ['ar', 'en',];

function emptyName(): Record<SupportedLocale, string> {
  return { ar: '', en: '',};
}

function emptyBasic(copy: ProviderPropertyCopy): BasicForm {
  return {
    name: emptyName(),
    slug: '',
    kind: 'property',
    transactionType: 'sale',
    projectId: '',
    parentPropertyId: '',
    reason: copy.wizard.placeholders.reason
  };
}

function emptyLocation(copy: ProviderPropertyCopy): LocationForm {
  return { locationId: '', mapUrl: '', latitude: '', longitude: '', reason: copy.wizard.placeholders.reason };
}

function basicFromProperty(property: PropertyData, copy: ProviderPropertyCopy): BasicForm {
  const name = emptyName();
  for (const locale of LOCALES) name[locale] = property.name[locale] ?? '';
  return {
    name,
    slug: property.slug,
    kind: property.kind,
    transactionType: property.transactionType,
    projectId: property.projectId ?? '',
    parentPropertyId: property.parentPropertyId ?? '',
    reason: copy.wizard.placeholders.reason
  };
}

function locationFromProperty(property: PropertyData, copy: ProviderPropertyCopy): LocationForm {
  return {
    locationId: property.locationId ?? '',
    mapUrl: property.mapUrl ?? '',
    latitude: property.coordinates === undefined ? '' : String(property.coordinates.latitude),
    longitude: property.coordinates === undefined ? '' : String(property.coordinates.longitude),
    reason: copy.wizard.placeholders.reason
  };
}

function errorState(error: unknown): Exclude<ProviderPropertyWizardState, 'loading' | 'success'> {
  if (error instanceof ApiClientError && (error.status === 401 || error.status === 403)) return 'permission';
  if (error instanceof ApiClientError && error.status === 404) return 'not_found';
  if (error instanceof ApiClientError && (error.code === 'NETWORK_ERROR' || error.code === 'ABORTED')) return 'retry';
  return 'error';
}

function navigationPath(locale: SupportedLocale, path: string): string {
  const url = new URL(path, 'http://sadat-real-estate.local');
  url.searchParams.set('lang', locale);
  return `${url.pathname}${url.search}${url.hash}`;
}

function statusPath(locale: SupportedLocale, propertyId: string, step: ProviderPropertyStep): string {
  return navigationPath(locale, `/provider/properties/${encodeURIComponent(propertyId)}/${step}`);
}

function setBrowserPath(path: string, replace: boolean): void {
  if (typeof window === 'undefined') return;
  if (replace) window.history.replaceState({}, '', path);
  else window.location.assign(path);
}

function textMap(values: Record<SupportedLocale, string>): Record<string, string> {
  return Object.fromEntries(LOCALES.flatMap(locale => {
    const value = values[locale].trim();
    return value === '' ? [] : [[locale, value]];
  }));
}

function StatePanel({ state, copy, onRetry }: { readonly state: Exclude<ProviderPropertyWizardState, 'success'>; readonly copy: ProviderPropertyCopy; readonly onRetry: () => void }) {
  const message = copy.states[state];
  const componentState = state === 'not_found' ? 'error' : state;
  return (
    <section className="provider-property-wizard__state" data-state={state} aria-label={message.title}>
      <StateMessage state={componentState} loadingVariant="form" title={message.title} message={message.body} onRetry={state === 'retry' ? onRetry : undefined} retryLabel={copy.retry} />
      {state === 'error' || state === 'not_found' ? <Button type="button" variant="secondary" size="sm" onClick={onRetry}>{copy.retry}</Button> : null}
    </section>
  );
}

function WizardSteps({ step, locale, copy }: { readonly step: ProviderPropertyStep; readonly locale: SupportedLocale; readonly copy: ProviderPropertyCopy }) {
  const labels = getProviderPropertyRailLabels(locale);
  const currentIndex = PROVIDER_PROPERTY_RAIL_STEPS.indexOf(step);
  return (
    <ol className="provider-property-wizard__steps" aria-label={copy.wizard.eyebrow}>
      {PROVIDER_PROPERTY_RAIL_STEPS.map((item, index) => {
        const complete = index < currentIndex;
        const active = index === currentIndex;
        return (
        <li key={item} aria-current={active ? 'step' : undefined} data-active={active || undefined} data-complete={complete || undefined}>
          <span aria-hidden="true">{complete ? '✓' : index + 1}</span>
          <strong>{labels[item]}</strong>
        </li>
        );
      })}
    </ol>
  );
}

function BasicFormView({
  locale,
  copy,
  form,
  setForm,
  onSubmit,
  mutationState,
  mutationMessage,
  validationError,
  invalidFields,
  sourceType,
  currentId,
  loadParents,
  loadParent,
  loadProjects,
  canLoadProjects
}: {
  readonly locale: SupportedLocale;
  readonly copy: ProviderPropertyCopy;
  readonly form: BasicForm;
  readonly setForm: (next: BasicForm) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>, continueAfter: boolean) => void;
  readonly mutationState: MutationState;
  readonly mutationMessage: string | undefined;
  readonly validationError: boolean;
  readonly invalidFields: readonly BasicValidationField[];
  readonly sourceType?: PropertyData['source']['sourceType'] | undefined;
  readonly currentId?: string | undefined;
  readonly loadParents: ProviderPropertyParentsLoader;
  readonly loadParent: ProviderPropertyLoadAction;
  readonly loadProjects: ProviderProjectsLoader;
  readonly canLoadProjects: boolean;
}) {
  const wizard = copy.wizard;
  const updateName = (value: string) => setForm({ ...form, name: { ...form.name, [locale]: value } });
  const saving = mutationState === 'saving';
  const fieldError = (field: BasicValidationField) => invalidFields.includes(field) ? wizard.validationMessages[field] : undefined;
  return (
    <form className="provider-property-wizard__form" data-form-step="basic" onSubmit={event => onSubmit(event, (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'continue')} noValidate>
      <div className="provider-property-wizard__intro">
        <p className="provider-dashboard__eyebrow">{wizard.eyebrow}</p>
        <h1 id="provider-property-wizard-title">{wizard.createTitle}</h1>
        <p>{wizard.createDescription}</p>
      </div>
      <WizardSteps step="basic" locale={locale} copy={copy} />
      <section className="provider-property-wizard__card" aria-labelledby="provider-property-core-title">
        <div className="provider-property-wizard__card-heading"><h2 id="provider-property-core-title">{wizard.basicTitle}</h2></div>
        <div className="provider-property-wizard__grid">
          <Input id="provider-property-name" label={wizard.labels.name} value={form.name[locale]} placeholder={wizard.placeholders.name} onChange={event => updateName(event.target.value)} state={fieldError('name') ? 'error' : 'default'} error={fieldError('name')} required />
          <p>{locale === 'ar' ? 'رابط العقار يتولد تلقائيًا عند الإنشاء ويظل ثابتًا عند التعديل.' : 'The property link is generated automatically on creation and stays unchanged on edits.'}</p>
          <div className="provider-property-wizard__field"><label htmlFor="provider-property-kind">{wizard.labels.kind}</label><select id="provider-property-kind" value={form.kind} onChange={event => setForm({ ...form, kind: event.target.value as BasicForm['kind'], parentPropertyId: '' })}><option value="property">{wizard.kindLabels.property}</option><option value="unit">{wizard.kindLabels.unit}</option></select></div>
          <div className="provider-property-wizard__field"><label htmlFor="provider-property-transaction">{wizard.labels.transaction}</label><select id="provider-property-transaction" value={form.transactionType} onChange={event => setForm({ ...form, transactionType: event.target.value as BasicForm['transactionType'] })}><option value="sale">{wizard.transactionLabels.sale}</option><option value="rent">{wizard.transactionLabels.rent}</option></select></div>
        </div>
        <p className="provider-property-wizard__help">{wizard.parentPicker.kindHelp}</p>
      </section>
      <section className="provider-property-wizard__card" aria-labelledby="provider-property-source-title">
        <div className="provider-property-wizard__card-heading"><h2 id="provider-property-source-title">{wizard.labels.sourceType}</h2></div>
        <p>{sourceType ? wizard.sourceTypeLabels[sourceType] : (locale === 'ar' ? 'يُحدد تلقائيًا من حسابك المعتمد.' : 'Determined automatically from your approved account.')}</p>
        <p>{locale === 'ar' ? 'المؤسسة هي المكتب أو الشركة المسجلة في حسابك. نربط العقار بها تلقائيًا عند الحفظ؛ لا تحتاج إدخال كود أو رقم سجل تجاري. الحساب الفردي لا يحتاج مؤسسة.' : 'Your organization is the office or company registered to your account. We link it automatically when you save. No code or registration number is needed. Individual accounts do not need an organization.'}</p>
        <div className="provider-property-wizard__grid provider-property-wizard__grid--links">
          <PropertyProjectPicker locale={locale} label={wizard.labels.projectId} value={form.projectId} onChange={projectId => setForm({ ...form, projectId })} load={loadProjects} canLoad={canLoadProjects} error={fieldError('projectId')} />
          {form.kind === 'unit' ? <ParentPropertyPicker locale={locale} copy={copy} value={form.parentPropertyId} currentId={currentId} onChange={id => setForm({ ...form, parentPropertyId: id })} load={loadParents} loadSelected={loadParent} error={fieldError('parentPropertyId')} /> : null}
        </div>
        {form.kind === 'unit' && !form.parentPropertyId && !form.projectId ? <aside className="provider-property-wizard__standalone" role="note">
          <p>{locale === 'ar' ? 'بتعلن عن شقة أو محل أو أرض لوحدها؟ اختار «عقار مستقل» وكمل. ربط العمارة أو المشروع مطلوب فقط لو الإعلان وحدة تابعة.' : 'Listing an apartment, shop or plot on its own? Choose a standalone property to continue. A parent building or project is only required for a linked unit.'}</p>
          <Button type="button" variant="secondary" onClick={() => { setForm({ ...form, kind: 'property', parentPropertyId: '' }); document.getElementById('provider-property-kind')?.focus(); }}>{locale === 'ar' ? 'إعلان عقار مستقل' : 'List a standalone property'}</Button>
        </aside> : null}
      </section>
      <section className="provider-property-wizard__contract-note" aria-label={wizard.contractBoundaryTitle}>
        <strong>{wizard.contractBoundaryTitle}</strong><p>{wizard.contractBoundaryBody}</p>
      </section>
      <div className="provider-property-wizard__field provider-property-wizard__reason"><label htmlFor="provider-property-reason">{wizard.labels.reason}</label><textarea id="provider-property-reason" rows={2} value={form.reason} placeholder={wizard.placeholders.reason} onChange={event => setForm({ ...form, reason: event.target.value })} aria-invalid={fieldError('reason') ? true : undefined} aria-describedby={fieldError('reason') ? 'provider-property-reason-error' : undefined} required />{fieldError('reason') ? <small id="provider-property-reason-error">{fieldError('reason')}</small> : null}</div>
      {validationError ? <div className="provider-property-wizard__form-error" role="alert"><strong>{wizard.validationTitle}</strong> {wizard.validationBody}<ul>{invalidFields.map(field => <li key={field}><button type="button" onClick={() => focusBasicField(field)}>{wizard.validationMessages[field]}</button></li>)}</ul></div> : null}
      {mutationMessage !== undefined ? <p className={`provider-property-wizard__form-message provider-property-wizard__form-message--${mutationState}`} role={mutationState === 'error' || mutationState === 'permission' ? 'alert' : 'status'}>{mutationMessage}</p> : null}
      <div className="provider-property-wizard__actions"><Button type="submit" name="intent" value="save" disabled={saving}>{saving ? wizard.saving : wizard.saveDraft}</Button><Button type="submit" name="intent" value="continue" variant="secondary" disabled={saving}>{wizard.continue}</Button></div>
    </form>
  );
}

function LocationFormView({
  propertyId,
  locale,
  copy,
  form,
  setForm,
  onSubmit,
  onBack,
  mutationState,
  mutationMessage,
  validationError,
  locations,
  locationsState,
  onRetryLocations,
  resolveMapCoordinates
}: {
  readonly locale: SupportedLocale;
  readonly copy: ProviderPropertyCopy;
  readonly form: LocationForm;
  readonly setForm: Dispatch<SetStateAction<LocationForm>>;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>, continueAfter: boolean) => void;
  readonly onBack: () => void;
  readonly mutationState: MutationState;
  readonly mutationMessage: string | undefined;
  readonly validationError: boolean;
  readonly locations: readonly ProviderPropertyLocationOption[];
  readonly locationsState: 'loading' | 'success' | 'error';
  readonly onRetryLocations: () => void;
  readonly resolveMapCoordinates: MapCoordinatesAction;
  readonly propertyId: string;
}) {
  const wizard = copy.wizard;
  const saving = mutationState === 'saving';
  const [locationSearch, setLocationSearch] = useState('');
  const [mapState, setMapState] = useState<'idle' | 'loading' | 'resolved' | 'unresolved'>('idle');
  const originalMap = useRef(form.latitude && form.longitude ? form.mapUrl : '');
  const manualRevision = useRef(0);
  const mapRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    const mapUrl = form.mapUrl.trim();
    if (!mapUrl || mapUrl === originalMap.current || !propertyMapUrlSchema.safeParse(mapUrl).success) { setMapState('idle'); return; }
    const controller = new AbortController();
    mapRequest.current = controller;
    const revision = manualRevision.current;
    setMapState('loading');
    const apply = (coordinates: MapCoordinates) => {
      if (controller.signal.aborted || manualRevision.current !== revision) return;
      setMapState(coordinates ? 'resolved' : 'unresolved');
      if (coordinates) setForm(previous => previous.mapUrl.trim() === mapUrl ? { ...previous, latitude: String(coordinates.latitude), longitude: String(coordinates.longitude) } : previous);
    };
    const point = coordinatesFromPropertyMapUrl(mapUrl);
    const timeout = window.setTimeout(() => {
      if (point) apply(point);
      else void resolveMapCoordinates(mapUrl, controller.signal).then(apply, () => apply(null));
    }, point ? 0 : 400);
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [form.mapUrl, resolveMapCoordinates, setForm]);
  const editCoordinate = (field: 'latitude' | 'longitude', value: string) => {
    manualRevision.current++;
    mapRequest.current?.abort();
    setMapState('idle');
    setForm(previous => ({ ...previous, [field]: value }));
  };
  const busy = saving || mapState === 'loading';
  const matches = filterProviderLocations(locations, locationSearch);
  const selected = locations.find(item => item.id === form.locationId);
  // A misspelled search must never leave the selection control with no choices.
  const choices = matches.length ? matches : locations;
  const visibleLocations = selected && !choices.includes(selected) ? [selected, ...choices] : choices;
  return (
    <form className="provider-property-wizard__form" onSubmit={event => { if (busy) { event.preventDefault(); return; } onSubmit(event, (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'continue'); }} noValidate>
      <div className="provider-property-wizard__intro"><p className="provider-dashboard__eyebrow">{wizard.eyebrow}</p><h1 id="provider-property-wizard-title">{wizard.createTitle}</h1><p>{wizard.createDescription}</p></div>
      <WizardSteps step="location" locale={locale} copy={copy} />
      <p className="provider-property-wizard__help">{locale === 'ar' ? 'لو بتعدّل عقارًا منشورًا، يظل ظاهرًا بنسخته الحالية أثناء حفظ المسودة. إرساله للمراجعة يوقف عرضه مؤقتًا لحين اعتماد الإدارة.' : 'A published listing stays visible while you save a draft. Submitting for review temporarily hides it until administration approves.'}</p>
      <section className="provider-property-wizard__card" aria-labelledby="provider-property-location-title">
        <div className="provider-property-wizard__card-heading"><h2 id="provider-property-location-title">{wizard.locationTitle}</h2><span>{wizard.steps.location}</span></div>
        <aside className="provider-property-wizard__help"><strong>{locale === 'ar' ? 'تصنيف العقار: سكني، تجاري أو غيره' : 'Property category: residential, commercial or another category'}</strong><p>{locale === 'ar' ? 'اختيار التصنيف ونوع العقار متاح في خطوة تفاصيل العقار التالية. احفظ أي تعديل للموقع قبل الانتقال.' : 'Choose the category and property type in the next Property details step. Save any location changes before moving on.'}</p><a href={navigationPath(locale, `/provider/properties/${encodeURIComponent(propertyId)}/details`)}>{locale === 'ar' ? 'اختيار التصنيف ونوع العقار' : 'Choose property category and type'}</a></aside>
        <div className="provider-property-wizard__grid">
          <div className="provider-property-wizard__field provider-property-wizard__location-picker">
            <label htmlFor="provider-property-location-search">{wizard.locationSearchLabel}</label>
            <input id="provider-property-location-search" type="search" value={locationSearch} placeholder={wizard.locationSearchPlaceholder} onChange={event => setLocationSearch(event.target.value)} />
            <p className="provider-property-wizard__help">{locale === 'ar' ? 'اكتب اسم المنطقة أو رقمها للبحث، ثم اضغط على النتيجة لاختيارها. لو لم تجدها، اختر من القائمة الكاملة بالأسفل.' : 'Search by area name or number, then select a result. If there is no match, choose from the full list below.'}</p>
            {locationsState === 'success' && locationSearch.trim() && matches.length ? <div className="provider-property-wizard__location-results" role="group" aria-label={locale === 'ar' ? 'اختيار المنطقة من النتائج' : 'Choose an area from results'}>{matches.slice(0, 10).map(location => <Button key={location.id} type="button" variant={form.locationId === location.id ? 'primary' : 'secondary'} size="sm" aria-pressed={form.locationId === location.id} onClick={() => { setForm({ ...form, locationId: location.id }); setLocationSearch(''); }}>{location.name[locale] ?? location.name.ar ?? location.name.en ?? location.slug}</Button>)}</div> : null}
            {locationsState === 'success' && locationSearch.trim() !== '' && locations.length > 0 ? <div className="provider-property-wizard__help">
              <p aria-live="polite">{locale === 'ar' ? `نتائج البحث: ${matches.length} من ${locations.length} مناطق. امسح البحث لعرض الكل.` : `Search results: ${matches.length} of ${locations.length} areas. Clear the search to show all.`}</p>
              {matches.length === 0 ? <p role="status">{wizard.locationSearchEmpty}</p> : null}
              <Button type="button" variant="secondary" size="sm" onClick={() => setLocationSearch('')}>{wizard.clearLocationSearch}</Button>
            </div> : null}
            <label htmlFor="provider-property-location-id">{wizard.labels.locationId}</label>
            <select id="provider-property-location-id" value={form.locationId} onChange={event => setForm({ ...form, locationId: event.target.value })} aria-invalid={validationError || undefined} disabled={locationsState !== 'success'}>
              <option value="">{locationsState === 'loading' ? wizard.locationCatalogLoading : wizard.locationSelectPlaceholder}</option>
              {visibleLocations.map(location => <option key={location.id} value={location.id}>{location.name[locale] ?? location.name.ar ?? location.name.en ?? location.slug}</option>)}
            </select>
            {locationsState === 'error' ? <button type="button" className="provider-property-wizard__catalog-retry" onClick={onRetryLocations}>{copy.retry}</button> : null}
          </div>
          <Input id="provider-property-map-url" label={wizard.labels.mapUrl} value={form.mapUrl} placeholder={wizard.placeholders.mapUrl} onChange={event => { originalMap.current = ''; setForm({ ...form, mapUrl: event.target.value, latitude: '', longitude: '' }); }} type="url" inputMode="url" state={validationError && form.mapUrl.trim() !== '' && !propertyMapUrlSchema.safeParse(form.mapUrl).success ? 'error' : 'default'} error={wizard.mapUrlError} />
          <Input id="provider-property-latitude" label={wizard.labels.latitude} value={form.latitude} placeholder={wizard.placeholders.latitude} inputMode="decimal" onChange={event => editCoordinate('latitude', event.target.value)} aria-invalid={validationError || undefined} />
          <Input id="provider-property-longitude" label={wizard.labels.longitude} value={form.longitude} placeholder={wizard.placeholders.longitude} inputMode="decimal" onChange={event => editCoordinate('longitude', event.target.value)} aria-invalid={validationError || undefined} />
        </div>
        <p className="provider-property-wizard__help">{wizard.coordinateHelp}</p>
        {mapState !== 'idle' ? <p className="provider-property-wizard__help" aria-live="polite">{mapState === 'loading' ? (locale === 'ar' ? 'جارٍ تحديد الإحداثيات من رابط الخريطة…' : 'Reading coordinates from the map link…') : mapState === 'resolved' ? (locale === 'ar' ? 'تم ملء خط العرض والطول تلقائيًا. راجع الموقع ثم احفظ.' : 'Latitude and longitude filled automatically. Check the location, then save.') : (locale === 'ar' ? 'لم نتمكن من استخراج نقطة دقيقة. يمكنك حفظ رابط الخريطة وحده، أو نسخ رابط دبوس الموقع أو إدخال الإحداثيات يدويًا.' : 'No exact point could be extracted. You can save the map link alone, copy a dropped-pin link, or enter coordinates manually.')}</p> : null}
        {locationsState === 'success' && locations.length === 0 ? <div className="provider-property-wizard__location-placeholder" role="status"><strong>{wizard.locationCatalogEmptyTitle}</strong><p>{wizard.locationCatalogEmptyBody}</p></div> : null}
        {locationsState === 'error' ? <div className="provider-property-wizard__location-placeholder" role="status"><strong>{wizard.locationCatalogUnavailableTitle}</strong><p>{wizard.locationCatalogUnavailableBody}</p></div> : null}
      </section>
      <section className="provider-property-wizard__contract-note" aria-label={wizard.contractBoundaryTitle}><strong>{wizard.contractBoundaryTitle}</strong><p>{wizard.contractBoundaryBody}</p></section>
      <div className="provider-property-wizard__field provider-property-wizard__reason"><label htmlFor="provider-property-reason">{wizard.labels.reason}</label><textarea id="provider-property-reason" rows={2} value={form.reason} placeholder={wizard.placeholders.reason} onChange={event => setForm({ ...form, reason: event.target.value })} required /></div>
      {validationError ? <p className="provider-property-wizard__form-error" role="alert"><strong>{wizard.validationTitle}</strong> {wizard.validationBody}</p> : null}
      {mutationMessage !== undefined ? <p className={`provider-property-wizard__form-message provider-property-wizard__form-message--${mutationState}`} role={mutationState === 'error' || mutationState === 'permission' ? 'alert' : 'status'}>{mutationMessage}</p> : null}
      <div className="provider-property-wizard__actions"><Button type="button" variant="secondary" disabled={saving} onClick={onBack}>{wizard.back}</Button><Button type="submit" name="intent" value="save" disabled={busy}>{saving ? wizard.saving : wizard.saveDraft}</Button><Button type="submit" name="intent" value="continue" variant="secondary" disabled={busy}>{wizard.continue}</Button></div>
    </form>
  );
}

export function ProviderPropertyWizard({ locale, session, step, propertyId, initialProjectId, authClient, apiOrigin, initialData, initialState = 'loading', load, create, save, loadLocations, resolveMapCoordinates, loadParents, loadProjects }: ProviderPropertyWizardProps) {
  const copy = getProviderPropertyCopy(locale);
  const currentCopy = useRef(copy);
  currentCopy.current = copy;
  const [property, setProperty] = useState<PropertyData | undefined>(initialData);
  const isNew = propertyId === undefined && property === undefined;
  const draftId = propertyId ?? property?.id;
  const [state, setState] = useState<ProviderPropertyWizardState>(() => isNew ? 'success' : initialData === undefined ? initialState : 'success');
  const [basic, setBasic] = useState<BasicForm>(() => initialData === undefined ? { ...emptyBasic(copy), ...(initialProjectId && /^[a-f0-9]{24}$/u.test(initialProjectId) ? { projectId: initialProjectId, kind: 'unit' as const } : {}) } : basicFromProperty(initialData, copy));
  const [location, setLocation] = useState<LocationForm>(() => initialData === undefined ? emptyLocation(copy) : locationFromProperty(initialData, copy));
  const [attempt, setAttempt] = useState(0);
  const [mutationState, setMutationState] = useState<MutationState>('idle');
  const [mutationMessage, setMutationMessage] = useState<string | undefined>();
  const [validationError, setValidationError] = useState(false);
  const [invalidFields, setInvalidFields] = useState<readonly BasicValidationField[]>([]);
  const [locations, setLocations] = useState<readonly ProviderPropertyLocationOption[]>([]);
  const [locationsState, setLocationsState] = useState<'loading' | 'success' | 'error'>('loading');
  const [locationsAttempt, setLocationsAttempt] = useState(0);
  const [projectAccess, setProjectAccess] = useState<boolean | undefined>(() => authClient?.getProviderApplicationStatus ? false : undefined);

  const loadAction = useMemo(() => load ?? ((id: string) => loadProviderProperty({ propertyId: id, apiOrigin, authorization: authClient })), [apiOrigin, authClient, load]);
  const createAction = useMemo(() => create ?? ((input: ProviderPropertyCreate) => createProviderProperty(input, { apiOrigin, authorization: authClient })), [apiOrigin, authClient, create]);
  const saveAction = useMemo(() => save ?? ((id: string, currentStep: ProviderPropertyStep, input: ProviderPropertyStepInput) => saveProviderPropertyStep(input, { propertyId: id, step: currentStep, apiOrigin, authorization: authClient })), [apiOrigin, authClient, save]);
  const locationsAction = useMemo(() => loadLocations ?? ((signal?: AbortSignal) => loadProviderPropertyLocations({ apiOrigin, ...(signal === undefined ? {} : { signal }) })), [apiOrigin, loadLocations]);
  const parentsAction = useMemo(() => loadParents ?? ((query, signal) => loadProviderPropertyParentOptions(query, { apiOrigin, authorization: authClient, ...(signal ? { signal } : {}) })), [loadParents, apiOrigin, authClient]);
  const mapCoordinatesAction = useMemo(() => resolveMapCoordinates ?? ((mapUrl: string, signal: AbortSignal) => resolveProviderPropertyMapCoordinates(mapUrl, { propertyId: draftId!, apiOrigin, authorization: authClient, signal })), [resolveMapCoordinates, draftId, apiOrigin, authClient]);
  const projectsAction = useMemo<ProviderProjectsLoader>(() => loadProjects ?? ((query, signal) => loadProviderProjects({ query, apiOrigin, authorization: authClient, ...(signal ? { signal } : {}) })), [apiOrigin, authClient, loadProjects]);
  const sessionRole = session.status === 'authenticated' ? session.role : undefined;

  useEffect(() => {
    if (session.status !== 'authenticated' || sessionRole !== 'provider') {
      setState('permission');
      return undefined;
    }
    if (isNew) {
      setState('success');
      return undefined;
    }
    if (initialData !== undefined && attempt === 0) {
      setProperty(initialData);
      setBasic(basicFromProperty(initialData, currentCopy.current));
      setLocation(locationFromProperty(initialData, currentCopy.current));
      setState('success');
      return undefined;
    }
    if (propertyId === undefined) return undefined;
    const controller = new AbortController();
    setState('loading');
    void loadAction(propertyId).then(next => {
      if (controller.signal.aborted) return;
      setProperty(next);
      setBasic(basicFromProperty(next, currentCopy.current));
      setLocation(locationFromProperty(next, currentCopy.current));
      setState('success');
    }).catch(error => {
      if (controller.signal.aborted) return;
      setState(errorState(error));
    });
    return () => controller.abort();
  }, [attempt, initialData, isNew, loadAction, propertyId, session.status, sessionRole]);

  useEffect(() => {
    if (step !== 'location' || state !== 'success' || session.status !== 'authenticated' || sessionRole !== 'provider') return undefined;
    const controller = new AbortController();
    setLocationsState('loading');
    void locationsAction(controller.signal).then(items => {
      if (controller.signal.aborted) return;
      setLocations(items);
      setLocationsState('success');
    }).catch(() => {
      if (!controller.signal.aborted) setLocationsState('error');
    });
    return () => controller.abort();
  }, [locationsAction, locationsAttempt, session.status, sessionRole, state, step]);

  const onRetry = () => setAttempt(value => value + 1);
  const mutationFailure = (error: unknown) => {
    if (error instanceof ApiClientError && (error.status === 401 || error.status === 403)) {
      setMutationState('permission');
      setMutationMessage(copy.states.permission.body);
      return;
    }
    setMutationState('error');
    const details = error instanceof ApiClientError ? error.apiError?.details : undefined;
    const fields = details?.flatMap(detail => detail.path?.map(String) ?? []) ?? [];
    const invalid = [...new Set(fields)].filter(field => field in copy.wizard.validationMessages) as BasicValidationField[];
    setInvalidFields(invalid); setValidationError(invalid.length > 0);
    setMutationMessage(invalid.length ? invalid.map(field => copy.wizard.validationMessages[field]).join(' · ') : copy.wizard.mutationError);
    if (invalid[0]) focusBasicField(invalid[0]);
  };

  const onBasicSubmit = async (event: FormEvent<HTMLFormElement>, continueAfter: boolean) => {
    event.preventDefault();
    if (mutationState === 'saving') return;
    setValidationError(false);
    setInvalidFields([]);
    setMutationMessage(undefined);
    const name = textMap(basic.name);
    const common = {
      kind: basic.kind,
      name,
      transactionType: basic.transactionType,
      ...(basic.projectId.trim() === '' ? (isNew ? {} : { projectId: null }) : { projectId: basic.projectId.trim().toLowerCase() }),
      ...(basic.kind !== 'unit' || basic.parentPropertyId.trim() === '' ? (isNew ? {} : { parentPropertyId: null }) : { parentPropertyId: basic.parentPropertyId.trim().toLowerCase() })
    };
    const parsed = isNew
      ? propertyCreateSchema.safeParse({ ...common, reason: basic.reason.trim() })
      : propertyCoreStepSchema.safeParse({ version: property?.version ?? 0, ...common, reason: basic.reason.trim() });
    if (!parsed.success) {
      const fields = parsed.error.issues.map(issue => String(issue.path[0]));
      const invalid = [...new Set(fields)].filter(field => field in copy.wizard.validationMessages) as BasicValidationField[];
      setInvalidFields(invalid);
      setValidationError(true);
      if (invalid[0]) focusBasicField(invalid[0]);
      return;
    }
    setMutationState('saving');
    try {
      const next = isNew ? await createAction(parsed.data as ProviderPropertyCreate) : await saveAction(draftId!, 'basic', parsed.data as PropertyCoreStep);
      setProperty(next);
      setBasic(basicFromProperty(next, copy));
      setLocation(locationFromProperty(next, copy));
      setMutationState('success');
      setMutationMessage(copy.wizard.saved);
      if (continueAfter) setBrowserPath(statusPath(locale, next.id, 'location'), false);
      else setBrowserPath(statusPath(locale, next.id, 'basic'), true);
    } catch (error) {
      mutationFailure(error);
    }
  };

  const onLocationSubmit = async (event: FormEvent<HTMLFormElement>, continueAfter: boolean) => {
    event.preventDefault();
    setValidationError(false);
    setMutationMessage(undefined);
    if (propertyId === undefined || property === undefined) {
      setState('not_found');
      return;
    }
    const hasLatitude = location.latitude.trim() !== '';
    const hasLongitude = location.longitude.trim() !== '';
    const coordinates = hasLatitude && hasLongitude ? { latitude: Number(location.latitude), longitude: Number(location.longitude) } : undefined;
    const parsed = propertyLocationStepSchema.safeParse({
      version: property.version,
      ...(location.locationId.trim() === '' ? {} : { locationId: location.locationId.trim().toLowerCase() }),
      ...(location.mapUrl.trim() === '' ? property.mapUrl === undefined ? {} : { mapUrl: null } : { mapUrl: location.mapUrl.trim() }),
      ...(coordinates === undefined ? property.coordinates === undefined ? {} : { coordinates: null } : { coordinates }),
      reason: location.reason.trim()
    });
    if (!parsed.success || hasLatitude !== hasLongitude) {
      setValidationError(true);
      if (location.mapUrl.trim() !== '' && !propertyMapUrlSchema.safeParse(location.mapUrl).success) document.getElementById('provider-property-map-url')?.focus();
      return;
    }
    setMutationState('saving');
    try {
      const next = await saveAction(propertyId, 'location', parsed.data as PropertyLocationStep);
      setProperty(next);
      setLocation(locationFromProperty(next, copy));
      setMutationState('success');
      setMutationMessage(copy.wizard.saved);
      if (continueAfter) setBrowserPath(navigationPath(locale, `/provider/properties/${encodeURIComponent(next.id)}/details`), false);
    } catch (error) {
      mutationFailure(error);
    }
  };

  const path = '/provider/properties/new/basic';
  return (
    <section className="provider-dashboard provider-property-wizard" data-screen-id={step === 'basic' ? 'PRV-03' : 'PRV-04'} data-route={step === 'basic' ? '/provider/properties/new/basic' : `/provider/properties/${propertyId === undefined ? '' : encodeURIComponent(propertyId)}/location`} data-device-scope="desktop">
      <ProviderNavigation locale={locale} activePath={path} authClient={authClient} onProjectAccess={step === 'basic' ? setProjectAccess : undefined} />
      <div className="provider-dashboard__content provider-property-wizard__content">
        {state !== 'success' ? <StatePanel state={state} copy={copy} onRetry={onRetry} /> : null}
        {state === 'success' ? (
          step === 'basic' ? <BasicFormView loadProjects={projectsAction} canLoadProjects={projectAccess !== false} currentId={draftId} loadParents={parentsAction} loadParent={loadAction} invalidFields={invalidFields} sourceType={property?.source.sourceType} locale={locale} copy={copy} form={basic} setForm={next => { setBasic(next); setInvalidFields([]); setValidationError(false); }} onSubmit={onBasicSubmit} mutationState={mutationState} mutationMessage={mutationMessage} validationError={validationError} /> : <LocationFormView propertyId={propertyId!} resolveMapCoordinates={mapCoordinatesAction} locale={locale} copy={copy} form={location} setForm={setLocation} onSubmit={onLocationSubmit} onBack={() => { if (propertyId !== undefined) setBrowserPath(statusPath(locale, propertyId, 'basic'), false); }} mutationState={mutationState} mutationMessage={mutationMessage} validationError={validationError} locations={locations} locationsState={locationsState} onRetryLocations={() => setLocationsAttempt(value => value + 1)} />
        ) : null}
      </div>
    </section>
  );
}
