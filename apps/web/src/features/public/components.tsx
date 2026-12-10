import { PublicPriceRoundingContext } from './price-display.tsx';
import { PublicFloatingActions } from './floating-actions.tsx';
import './codzhub-credit.css';
import { PropertyProjectLabel } from './property-project-label.tsx';
import { PropertyViews } from './property-views.tsx';
import { CarouselArrow, useOutgoingSlide } from './carousel.tsx';
import { canonicalImageSources } from './image-variants.ts';
import { categoryImageUrl } from '../design_system/category-image.ts';
import { FeaturedCard, FEATURED_CARD_SECONDS } from './featured-card.tsx';
import { TipCard } from './tip-card.tsx';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type {
  PublicHomepageBanner,
  PublicHomepageCategory,
  PublicHomepageContent,
  PublicHomepageData,
  PublicHomepageLocation,
  PublicHomepageMetric,
  PublicHomepageProperty,
  PublicHomepageSection,
  AuthRoleType,
  SupportedLocale
} from '@sadat-real-estate/contracts';
import { ApiClientError } from '../contracts/index.ts';
import { CustomSelect, PropertyCard, Toast } from '../design_system/index.ts';
import { LocaleSwitcher, replaceLocaleInUrl } from '../localization/index.ts';
import { UxStateView, type UxState } from '../ux_states/index.ts';
import { getPublicHomepageCopy, type PublicHomepageCopy } from './copy.ts';
import { getPublicPropertyListingCopy } from './listing-copy.ts';
import { publicPropertyComparisonUrl } from './compare-data.ts';
import { defaultPublicHomepageLoader, type PublicHomepageLoader } from './data.ts';
import { getWhatsAppLink } from '../frontend_foundation/config.ts';
import { usePublicContact, WhatsAppIcon } from './contact.tsx';
import {
  formatMoney,
  isHomepageEmpty,
  localizedText,
  ordered,
  propertyFeatures
} from './model.ts';
import './styles.css';
import { HomepagePriceRange, isHomepagePriceRangeValid } from './price-range.tsx';
import { PublicNotificationBell } from './notification-bell.tsx';

export type PublicHomepageViewState = Extract<UxState, 'loading' | 'empty' | 'error' | 'retry' | 'success' | 'permission'>;

export const PublicAuthRoleContext = createContext<AuthRoleType | undefined>(undefined);

export interface PublicHomepageProps {
  readonly locale: SupportedLocale;
  readonly authenticatedRole?: AuthRoleType | undefined;
  readonly initialData?: PublicHomepageData | undefined;
  readonly initialState?: 'loading' | 'retry' | undefined;
  readonly load?: PublicHomepageLoader | undefined;
}

export function safePublicUrl(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  try {
    const url = new URL(value, 'http://sadat-real-estate.local');
    return url.protocol === 'http:' || url.protocol === 'https:' || value.startsWith('/')
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

export function PublicCategoryGlyph({ slug }: { readonly slug: string }) {
  const normalizedSlug = slug.toLowerCase();
  const icon = normalizedSlug.includes('land') || normalizedSlug.includes('roof')
    ? <><path d="M3 15 8 9l3 3 3-4 3 7" /><path d="M3 17h14" /></>
    : normalizedSlug.includes('shop') || normalizedSlug.includes('showroom') || normalizedSlug.includes('commercial')
      ? <><path d="M4 8h12l-1-4H5L4 8Z" /><path d="M5 8v8h10V8M8 11h2v5" /></>
      : normalizedSlug.includes('office') || normalizedSlug.includes('room')
        ? <><path d="M4 3h12v14H4Z" /><path d="M7 7h2M11 7h2M7 11h2M11 11h2M8 17v-3h4v3" /></>
        : normalizedSlug.includes('warehouse') || normalizedSlug.includes('factory')
          ? <><path d="m3 8 7-5 7 5v9H3Z" /><path d="M6 17v-5h3v5M12 12h2v2h-2M12 8h2v2h-2" /></>
          : normalizedSlug.includes('villa') || normalizedSlug.includes('house') || normalizedSlug.includes('duplex')
            ? <><path d="m3 9 7-6 7 6v8H3Z" /><path d="M8 17v-4h4v4M6 9h.01M14 9h.01" /></>
            : <><path d="m3 9 7-6 7 6v8H3Z" /><path d="M6 12h2M12 12h2M8 17v-4h4v4" /></>;

  return (
    <span className="public-category-glyph" data-category-glyph={slug} aria-hidden="true">
      <svg viewBox="0 0 20 20" focusable="false">{icon}</svg>
    </span>
  );
}

export const canonicalHomepageCategories: ReadonlyArray<PublicHomepageCategory> = Object.freeze([
  { id: '222222222222222222222222', slug: 'restaurants-cafes', name: { ar: 'مطاعم وكافيهات', en: 'Restaurants and cafés' }, imageUrl: '/assets/canonical/public/category-restaurants-cafes.png', propertyCount: 0, order: 10 },
  { id: '333333333333333333333333', slug: 'showrooms', name: { ar: 'صالات عرض', en: 'Showrooms' }, imageUrl: '/assets/canonical/public/category-showrooms.png', propertyCount: 0, order: 20 },
  { id: '444444444444444444444444', slug: 'full-commercial-building', name: { ar: 'مبنى تجاري كامل', en: 'Full commercial building' }, imageUrl: '/assets/canonical/public/category-full-commercial-building.png', propertyCount: 0, order: 30 },
  { id: '555555555555555555555555', slug: 'room', name: { ar: 'غرفة', en: 'Room' }, imageUrl: '/assets/canonical/public/category-room.png', propertyCount: 0, order: 40 },
  { id: '666666666666666666666666', slug: 'roof', name: { ar: 'روف', en: 'Roof' }, imageUrl: '/assets/canonical/public/category-roof.png', propertyCount: 0, order: 50 },
  { id: '777777777777777777777777', slug: 'duplex', name: { ar: 'دوبلكس', en: 'Duplex' }, imageUrl: '/assets/canonical/public/category-duplex.png', propertyCount: 0, order: 60 },
  { id: '888888888888888888888888', slug: 'villa', name: { ar: 'فيلا', en: 'Villa' }, imageUrl: '/assets/canonical/public/category-villa.png', propertyCount: 0, order: 70 }
]);

export function fallbackPropertyImage(slug?: string, kind?: string): string {
  const key = `${slug ?? ''} ${kind ?? ''}`.toLowerCase();
  if (key.includes('duplex')) return '/assets/canonical/public/listing-property-duplex.png';
  if (key.includes('rent')) return '/assets/canonical/public/listing-property-rental.png';
  if (key.includes('villa')) return '/assets/canonical/public/listing-property-villa.png';
  if (key.includes('office')) return '/assets/canonical/public/listing-property-office.png';
  if (key.includes('land')) return '/assets/canonical/public/listing-property-land.png';
  return '/assets/canonical/public/listing-property-home.png';
}

function errorState(error: unknown): PublicHomepageViewState {
  if (error instanceof ApiClientError && (error.status === 401 || error.status === 403)) {
    return 'permission';
  }
  if (error instanceof ApiClientError && error.code === 'NETWORK_ERROR') return 'retry';
  return 'error';
}

function stateCopy(state: PublicHomepageViewState, copy: PublicHomepageCopy): { readonly title: string; readonly body: string } {
  switch (state) {
    case 'loading':
      return { title: copy.loadingTitle, body: copy.loadingBody };
    case 'empty':
      return { title: copy.emptyTitle, body: copy.emptyBody };
    case 'error':
      return { title: copy.errorTitle, body: copy.errorBody };
    case 'retry':
      return { title: copy.retryTitle, body: copy.retryBody };
    case 'permission':
      return { title: copy.permissionTitle, body: copy.permissionBody };
    case 'success':
      return { title: copy.featuredProperties, body: copy.heroFallbackBody };
  }
}

export function PublicSiteHeader({
  locale,
  copy,
  activePath = '/',
  authenticatedRole
}: {
  readonly locale: SupportedLocale;
  readonly copy: PublicHomepageCopy;
  readonly activePath?: string;
  readonly authenticatedRole?: AuthRoleType | undefined;
}) {
  const contextRole = useContext(PublicAuthRoleContext);
  const role = authenticatedRole ?? contextRole;
  const [menuOpen, setMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const measure = () => header.parentElement?.style.setProperty('--public-header-height', `${header.offsetHeight}px`);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(header);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, []);
  const nav = locale === 'ar'
    ? { ...copy.nav, community: '\u0627\u0644\u0643\u0648\u0645\u064a\u0648\u0646\u062a\u064a', about: '\u0645\u0646 \u0646\u062d\u0646', team: '\u0641\u0631\u064a\u0642 \u0627\u0644\u0639\u0645\u0644' }
    : copy.nav;
  const links: ReadonlyArray<readonly [string, string]> = [
    ['/', nav.home],
    ['/properties', nav.properties],
    ['/developers', nav.developers],
    ['/articles', nav.articles],
    ['/community', nav.community],
    ['/about', nav.about],
    ['/team', nav.team]
  ];
  const accountHref = role === 'admin'
    ? '/admin'
    : role === 'provider'
      ? '/provider'
      : '/seeker';
  const localeHref = (href: string) => replaceLocaleInUrl(href, locale);
  const accountLabel = locale === 'ar' ? 'حسابي' : 'My account';
  const accountActions = role === undefined ? <>
    <a className="public-homepage__login" href={localeHref('/auth/login')}>{copy.login}</a>
    <a className="public-homepage__signup" href={localeHref('/auth/register')}>{copy.createAccount}</a>
  </> : <a className="public-homepage__signup public-homepage__account" href={localeHref(accountHref)}>{accountLabel}</a>;

  useEffect(() => {
    if (!menuOpen || typeof window === 'undefined') return undefined;
    const previousOverflow = document.body.style.overflow;
    const desktopQuery = window.matchMedia?.('(min-width: 701px)');
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    const onBreakpointChange = () => {
      if (desktopQuery?.matches) setMenuOpen(false);
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    desktopQuery?.addEventListener('change', onBreakpointChange);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
      desktopQuery?.removeEventListener('change', onBreakpointChange);
    };
  }, [menuOpen]);

  return (
    <header ref={headerRef} className="public-homepage__header">
      <a className="public-homepage__brand" href={localeHref('/')} aria-label={copy.brand}>
        <img src="/assets/sadat-real-estate-logo.png" alt={copy.brand} width={636} height={557} decoding="async" loading="eager" />
      </a>
      <button
        type="button"
        className={`public-homepage__menu-backdrop${menuOpen ? ' is-open' : ''}`}
        aria-label={locale === 'ar' ? 'إغلاق خلفية القائمة' : 'Close menu backdrop'}
        aria-hidden={!menuOpen}
        tabIndex={menuOpen ? 0 : -1}
        onClick={() => setMenuOpen(false)}
      />
      <nav id="public-site-navigation" className={`public-homepage__nav${menuOpen ? ' is-open' : ''}`} aria-label={nav.home}>
        <div className="public-homepage__mobile-menu-heading">
          <span>{locale === 'ar' ? 'القائمة الرئيسية' : 'Main menu'}</span>
          <small>{copy.brand}</small>
        </div>
        {links.map(([href, label]) => <a key={href} href={localeHref(href)} aria-current={href === activePath ? 'page' : undefined} onClick={() => setMenuOpen(false)}>{label}</a>)}
        <div className="public-homepage__mobile-actions" aria-hidden={!menuOpen}>
          <LocaleSwitcher locale={locale} label={copy.localeLabel} placement="up" />
          {role === undefined ? <>
            <a className="public-homepage__login" href={localeHref('/auth/login')} onClick={() => setMenuOpen(false)}>{copy.login}</a>
            <a className="public-homepage__signup" href={localeHref('/auth/register')} onClick={() => setMenuOpen(false)}>{copy.createAccount}</a>
          </> : <a className="public-homepage__signup public-homepage__account" href={localeHref(accountHref)} onClick={() => setMenuOpen(false)}>{accountLabel}</a>}
        </div>
      </nav>
      <div className="public-homepage__actions">
        <LocaleSwitcher locale={locale} label={copy.localeLabel} />
        {accountActions}
        {role !== undefined && <PublicNotificationBell role={role} locale={locale} />}
        <button
          type="button"
          className="public-homepage__menu-toggle"
          aria-label={menuOpen ? (locale === 'ar' ? 'إغلاق القائمة' : 'Close menu') : (locale === 'ar' ? 'فتح القائمة' : 'Open menu')}
          aria-controls="public-site-navigation"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(value => !value)}
        >
          <span aria-hidden="true" />
          <span aria-hidden="true" />
          <span aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}

export function PublicMediaImage({
  src,
  alt,
  fallback,
  className,
  loading = 'lazy',
  previewWidth = 960,
  sizes,
  priority,
  showLoading
}: {
  readonly src?: string | undefined;
  readonly alt: string;
  readonly fallback: ReactNode;
  readonly className?: string | undefined;
  readonly loading?: 'eager' | 'lazy';
  readonly previewWidth?: 160 | 320 | 960 | 1600;
  readonly sizes?: string;
  readonly priority?: boolean;
  readonly showLoading?: boolean;
}) {
  const [status, setStatus] = useState<{ url: string; ready: boolean }>();
  const picture = useRef<HTMLImageElement>(null);
  let imageUrl = safePublicUrl(src);
  let srcSet: string | undefined;
  if (imageUrl !== undefined && /^\/api\/v1\/public\/properties\/[a-f\d]{24}\/media\/[a-f\d]{24}\/content(?:\?|$)/u.test(imageUrl)) {
    const preview = new URL(imageUrl, 'http://sadat-real-estate.local');
    const variant = (width: number) => {
      preview.searchParams.set('width', String(width));
      return `${preview.pathname}${preview.search}`;
    };
    imageUrl = variant(previewWidth);
    if (sizes && previewWidth >= 320) srcSet = [320, 960, 1600].filter(width => width <= previewWidth).map(width => `${variant(width)} ${width}w`).join(', ');
  }
  useEffect(() => {
    const image = picture.current;
    if (imageUrl && image?.complete && image.currentSrc) setStatus({ url: imageUrl, ready: image.naturalWidth > 0 });
  }, [imageUrl]);
  const ready = status?.url === imageUrl ? status?.ready : undefined;
  if (imageUrl === undefined || ready === false) return <>{fallback}</>;
  const imageSources = srcSet ? { srcSet, sizes } : canonicalImageSources(imageUrl, sizes);
  return <>
    {showLoading && !ready ? <span className="public-media-loading" aria-hidden="true" /> : null}
    <img key={imageUrl} ref={picture} className={className} src={imageUrl} {...imageSources} alt={alt} decoding="async" loading={loading} {...(priority ? { fetchPriority: 'high' as const } : {})} data-media-loaded={showLoading && ready ? '' : undefined} onLoad={showLoading ? () => setStatus({ url: imageUrl, ready: true }) : undefined} onError={() => setStatus({ url: imageUrl, ready: false })} />
  </>;
}

const PUBLIC_SITE_FOOTER_RESPONSIVE_CSS = `
.public-site-footer .public-site-footer__contact-links a{display:flex;align-items:center;gap:.5rem;min-block-size:2.75rem}
.public-site-footer__hours{display:flex;align-items:flex-start;gap:1rem;inline-size:calc(100% - 2rem);max-inline-size:48rem;box-sizing:border-box;margin:0 auto 1.5rem;padding:1.25rem;border:1px solid #d3a13d80;border-radius:1rem;background:linear-gradient(120deg,#254d4b,#1d353f);box-shadow:0 .5rem 1.5rem #00000014;color:#f8f3e6}
.public-site-footer__hours>svg{flex:none;inline-size:2.75rem;block-size:2.75rem;padding:.5rem;box-sizing:border-box;border-radius:.75rem;background:#d3a13d26;color:#f3cf85}
.public-site-footer__hours>div{min-inline-size:0}
.public-site-footer__hours h2{margin:0 0 .375rem;color:#f3cf85;font-size:1rem;line-height:1.5}
.public-site-footer__hours p{margin:0;color:#f8f3e6;font-size:.875rem;line-height:1.9;white-space:pre-line;overflow-wrap:anywhere}
.public-site-footer__contact-links svg{inline-size:1.25rem;block-size:1.25rem;flex-shrink:0}
.public-site-footer a{transition:color .2s ease-in-out,background-color .2s ease-in-out}
@media(prefers-reduced-motion:no-preference){
:is(.public-homepage,.public-property-details,.public-developer-profile,.public-developers,.public-property-listing) :is(button,.ui-button){transition:background-color .2s ease-in-out,color .2s ease-in-out,box-shadow .2s ease-in-out,transform .15s ease-in-out}
:is(.public-homepage,.public-property-details,.public-developer-profile,.public-developers,.public-property-listing) button:active:not(:disabled){transform:scale(.98)}
.public-developer-profile__icon--arrow{transition:transform .2s ease-in-out}
.public-developer-profile a:hover .public-developer-profile__icon--arrow,.public-developer-profile button:hover .public-developer-profile__icon--arrow{transform:translateX(3px)}
[dir=rtl] .public-developer-profile a:hover .public-developer-profile__icon--arrow,[dir=rtl] .public-developer-profile button:hover .public-developer-profile__icon--arrow{transform:translateX(-3px) scaleX(-1)}
.public-homepage__search-tabs button{transition:background-color .25s ease-in-out,color .25s ease-in-out,box-shadow .25s ease-in-out}
}
.public-developer-profile__inquiry button:disabled{opacity:.65;cursor:default}
.public-developer-profile__inquiry [role=status]{color:#125345;line-height:1.7}

.public-site-footer a:hover,.public-site-footer a:focus-visible{color:#f3d58c}
.public-site-footer a:focus-visible{outline:2px solid #f3d58c;outline-offset:3px}
.public-site-footer .public-site-footer__social a{display:inline-flex;align-items:center;justify-content:center;inline-size:2.75rem;block-size:2.75rem;color:#fff;background:var(--social-brand,#365046);border:0}
.public-site-footer .public-site-footer__social a:hover,.public-site-footer .public-site-footer__social a:focus-visible{background:var(--social-brand,#365046);color:#fff}
.public-site-footer .public-site-footer__social a:focus-visible{outline:3px solid #fff;outline-offset:3px}
.public-site-footer .public-site-footer__social a:active{box-shadow:inset 0 0 0 2px rgb(255 255 255/.5)}
.public-site-footer .public-site-footer__social a[aria-label="Facebook"]{--social-brand:#0866ff}
.public-site-footer .public-site-footer__social a[aria-label="Instagram"]{--social-brand:radial-gradient(circle at 30% 110%,#ffdc80 0%,#fcaf45 20%,#f77737 35%,#e1306c 55%,#c13584 70%,#833ab4 85%,#405de6 100%)}
.public-site-footer .public-site-footer__social a[aria-label="WhatsApp"]{--social-brand:#25d366}
.public-site-footer .public-site-footer__social svg{fill:none;stroke:currentColor}
.public-site-footer .public-site-footer__social a[aria-label="Facebook"] svg{fill:currentColor;stroke:none}
.public-homepage__whatsapp-action{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;min-block-size:2.75rem}
.public-homepage__whatsapp-action svg,.public-property-details__button-icon svg{inline-size:1.25rem;block-size:1.25rem;flex-shrink:0}
.public-developer-profile__whatsapp-button{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;min-block-size:2.75rem;text-decoration:none}
.public-developer-profile__whatsapp-button:hover,.public-developer-profile__whatsapp-button:focus-visible{background:#146b46;color:#fff}
.public-developer-profile__whatsapp-button:focus-visible{outline:2px solid #146b46;outline-offset:3px}
.public-homepage__platform-callout{direction:inherit}
.public-homepage__platform-callout>div{direction:inherit}

@media (min-width:701px){
.public-homepage__footer.public-site-footer{padding:0}
.public-site-footer__main{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2rem;max-inline-size:80rem;margin-inline:auto;padding:2.5rem 2rem}
.public-site-footer__desktop-description,.public-site-footer__desktop-legal{display:inline}
.public-site-footer__mobile-description,.public-site-footer__mobile-policy{display:none}
.public-site-footer__contact-links img{display:block}
.public-site-footer__follow{margin:0;border-block-start:1px solid rgb(255 255 255/.1)}
.public-site-footer__follow-inner{justify-content:space-between;gap:var(--space-lg);max-inline-size:80rem;margin-inline:auto;padding:1.25rem 2rem}
.public-site-footer__follow-copy{display:grid;gap:.25rem}
.public-site-footer__social a{inline-size:2.25rem;block-size:2.25rem}
.public-site-footer__social svg{inline-size:1rem;block-size:1rem}
.public-site-footer__bottom{margin:0;padding:1rem 0;font-size:var(--font-size-small);line-height:inherit}
}
@media (min-width:1051px){
.public-homepage__footer.public-site-footer{block-size:auto;min-block-size:25.875rem;margin-block-start:5rem}
.public-site-footer__main{grid-template-columns:minmax(0,1.25fr) repeat(4,minmax(0,1fr));column-gap:1.5rem;row-gap:1.5rem;block-size:auto;padding:1.5rem 3.5rem}
.public-site-footer__logo{inline-size:10rem;block-size:7.0625rem;margin-block-end:1rem}
.public-site-footer__brand{inline-size:100%;max-inline-size:none}
.public-site-footer__brand>p{inline-size:min(16.625rem,100%);margin-inline:auto;padding-block-start:1rem;font-size:.875rem;line-height:1.625;text-align:center}
.public-site-footer__follow{block-size:5.5625rem}
.public-site-footer__follow-inner{padding:1.5rem}
.public-site-footer__follow strong{font-size:.875rem;line-height:1.25rem}
.public-site-footer__follow span{display:block;padding-block-start:.25rem;color:rgb(255 255 255/.4);font-size:.75rem;line-height:1rem}
.public-site-footer__social{gap:.625rem}
.public-site-footer__social a{inline-size:2.5rem;block-size:2.5rem;border-radius:1.125rem}
.public-site-footer__social svg{inline-size:1.25rem;block-size:1.25rem}
.public-site-footer__bottom{block-size:3.3125rem;padding:1.0625rem 0 1rem;color:rgb(255 255 255/.4);font-size:.875rem;line-height:1.25rem}
}`;

export function PublicSiteFooter({ locale, description }: { readonly locale: SupportedLocale; readonly description?: string | undefined }) {
  const contact = usePublicContact();
  const whatsapp = getWhatsAppLink(undefined, contact.whatsappNumber);
  const copy = getPublicHomepageCopy(locale);
  const support = locale === 'ar'
    ? { title: 'خدمة العملاء', contact: 'اتصل بنا', complaint: 'إرسال شكوى', unavailable: 'بيانات التواصل غير متاحة حاليًا.', message: 'مرحبًا خدمة عملاء عقارات السادات، أود تقديم شكوى.\nالاسم:\nتفاصيل الشكوى:\nرقم العقار أو الطلب (إن وجد):' }
    : { title: 'Customer service', contact: 'Contact us', complaint: 'Send a complaint', unavailable: 'Contact details are currently unavailable.', message: 'Hello Sadat Real Estate customer service, I would like to submit a complaint.\nName:\nComplaint details:\nProperty or request reference (if available):' };
  const complaintLink = getWhatsAppLink(support.message, contact.whatsappNumber);
  const officeAddress = localizedText(contact.address, locale);
  const officeMap = contact.mapUrl ?? (officeAddress ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(officeAddress)}` : undefined);
  // The approved public design uses one platform-level footer description on every
  // public route. Keep the prop for existing callers, but do not let a
  // feature-specific description change the shared visual/content contract.
  const footerDescription = description === copy.footerDescription ? description : copy.footerDescription;
  const labels = locale === 'ar'
    ? { explore: 'الصفحات', company: 'الشركة', contact: 'تواصل معنا', follow: 'تابع عقارات السادات', followBody: 'ابقَ على اطلاع بأحدث العروض والأخبار', privacy: 'سياسة الخصوصية', legal: 'سياسة الخصوصية · الشروط والأحكام', copyright: '© 2026 منصة السادات للعقارات — جميع الحقوق محفوظة', mobileDescription: 'بوابتك الموثوقة لعقارات مدينة السادات — بيعاً وإيجاراً بأعلى موثوقية.', phone: '01001234567', whatsapp: 'تواصل عبر واتساب', address: 'مدينة السادات، مصر' }
    : { explore: 'Pages', company: 'Company', contact: 'Contact us', follow: 'Follow Sadat Real Estate', followBody: 'Stay informed about the latest listings and news', privacy: 'Privacy policy', legal: 'Privacy policy · Terms and conditions', copyright: '© 2026 Sadat Real Estate — All rights reserved', mobileDescription: 'Your trusted gateway to Sadat City real estate — sales and rentals with confidence.', phone: '01001234567', whatsapp: 'Contact on WhatsApp', address: 'Sadat City, Egypt' };
  const nav = locale === 'ar'
    ? { ...copy.nav, community: '\u0627\u0644\u0643\u0648\u0645\u064a\u0648\u0646\u062a\u064a', about: '\u0645\u0646 \u0646\u062d\u0646', team: '\u0641\u0631\u064a\u0642 \u0627\u0644\u0639\u0645\u0644' }
    : copy.nav;
  return (
    <footer className="public-homepage__footer public-site-footer">
      <style>{PUBLIC_SITE_FOOTER_RESPONSIVE_CSS}</style>
      <div className="public-site-footer__main">
        <div className="public-site-footer__brand">
          <img className="public-site-footer__logo" src="/assets/sadat-real-estate-logo.png" alt="" width={636} height={557} decoding="async" loading="lazy" />
          <p><span className="public-site-footer__desktop-description">{footerDescription}</span><span className="public-site-footer__mobile-description">{labels.mobileDescription}</span></p>
        </div>
        <div>
          <p className="public-homepage__footer-title">{labels.explore}</p>
          <div className="public-homepage__footer-links">
            <a href={`/properties?lang=${locale}`}>{nav.properties}</a>
            <a href={`/developers?lang=${locale}`}>{nav.developers}</a>
            <a href={`/articles?lang=${locale}`}>{nav.articles}</a>
            <a href={`/community?lang=${locale}`}>{nav.community}</a>
          </div>
        </div>
        <div>
          <p className="public-homepage__footer-title">{labels.company}</p>
          <div className="public-homepage__footer-links">
            <a href={`/about?lang=${locale}`}>{nav.about}</a>
            <a href={`/team?lang=${locale}`}>{nav.team}</a>
            <span className="public-site-footer__mobile-policy">{labels.privacy}</span>
          </div>
        </div>
        <div>
          <p className="public-homepage__footer-title">{labels.contact}</p>
          <div className="public-homepage__footer-links public-site-footer__contact-links">
            {contact.phone ? <a href={`tel:${contact.phone}`}><bdi>{contact.phone}</bdi><img src="/assets/figma/public-footer-phone.svg" alt="" /></a> : null}
            {whatsapp ? <a href={whatsapp} target="_blank" rel="noopener noreferrer">{labels.whatsapp}<WhatsAppIcon /></a> : null}
            {officeMap ? <a href={officeMap} target="_blank" rel="noopener noreferrer">{officeAddress ?? labels.address}<img src="/assets/figma/public-footer-location.svg" alt="" /></a> : <span>{labels.address}<img src="/assets/figma/public-footer-location.svg" alt="" /></span>}
          </div>
        </div>
        <div className="public-site-footer__support" role="group" aria-labelledby="public-footer-support-title">
          <p id="public-footer-support-title" className="public-homepage__footer-title">{support.title}</p>
          <div className="public-homepage__footer-links public-site-footer__contact-links">
            {whatsapp ? <a href={whatsapp} target="_blank" rel="noopener noreferrer">{support.contact}<WhatsAppIcon /></a> : null}
            {complaintLink ? <a href={complaintLink} target="_blank" rel="noopener noreferrer">{support.complaint}<WhatsAppIcon /></a> : null}
            {!whatsapp ? <span>{support.unavailable}</span> : null}
          </div>
        </div>
      </div>
      {localizedText(contact.workingHours, locale) ? <section className="public-site-footer__hours" aria-labelledby="public-footer-hours-title">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <div><h2 id="public-footer-hours-title">{locale === 'ar' ? 'ساعات العمل' : 'Working hours'}</h2><p>{localizedText(contact.workingHours, locale)}</p></div>
      </section> : null}
      <div className="public-site-footer__follow">
        <div className="public-site-footer__follow-inner">
          <div className="public-site-footer__follow-copy"><strong>{labels.follow}</strong><span>{labels.followBody}</span></div>
          <div className="public-site-footer__social" aria-label="social links">
            {contact.facebookUrl ? <a href={contact.facebookUrl} target="_blank" rel="noopener noreferrer" aria-label="Facebook"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 8h3V4h-3c-3.31 0-5 1.69-5 5v3H6v4h3v4h4v-4h3l1-4h-4V9c0-.67.33-1 1-1Z" /></svg></a> : null}
            {contact.instagramUrl ? <a href={contact.instagramUrl} target="_blank" rel="noopener noreferrer" aria-label="Instagram"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4" /><circle cx="12" cy="12" r="3.5" /><circle cx="17.25" cy="6.75" r=".75" fill="currentColor" stroke="none" /></svg></a> : null}
            {whatsapp ? <a href={whatsapp} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp"><WhatsAppIcon /></a> : null}
          </div>
        </div>
      </div>
      <div className="public-site-footer__bottom">
        <span>{labels.copyright}<span className="public-site-footer__desktop-legal"> · {labels.legal}</span></span>
      </div>
      <div className="public-site-footer__credit" dir="ltr" lang="en">
        <span className="public-site-footer__credit-author">Ziad <span>Elsayed</span></span>
        <span className="public-site-footer__credit-year">© 2026</span>
        <a href="https://codzhub.com/" target="_blank" rel="noopener noreferrer" aria-label={locale === 'ar' ? 'تصميم وتطوير CodzHub' : 'Designed and developed by CodzHub'}><strong><span>Codz</span><span>Hub</span></strong><img className="public-site-footer__credit-mark" src="/assets/brand/codzhub-code-spark-light.png" width="36" height="36" alt="" /></a>
      </div>
      <PublicFloatingActions locale={locale} whatsapp={whatsapp} />
    </footer>
  );
}

function BannerMedia({
  banner,
  copy,
  locale,
  hidden,
  exiting = false,
  onLoad
}: {
  readonly banner: PublicHomepageBanner | undefined;
  readonly copy: PublicHomepageCopy;
  readonly locale: SupportedLocale;
  readonly hidden: boolean;
  readonly exiting?: boolean;
  readonly onLoad: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const fallbackHero = '/assets/canonical/public/home-hero-sadat-city.png';
  const imageUrl = (failed ? undefined : safePublicUrl(banner?.imageUrl)) ?? fallbackHero;
  const imageAlt = localizedText(banner?.altText, locale) ?? localizedText(banner?.title, locale) ?? copy.brand;

  return (
    <img
      className="public-homepage__hero-image"
      src={imageUrl}
      {...canonicalImageSources(imageUrl)}
      alt={imageAlt}
      decoding="async"
      loading="eager"
      fetchPriority={hidden ? 'low' : 'high'}
      hidden={hidden && !exiting}
      aria-hidden={hidden}
      data-active={!hidden || undefined}
      data-exiting={exiting || undefined}
      style={hidden && !exiting ? { display: 'none' } : undefined}
      ref={node => { if (node?.complete && node.naturalWidth > 0) onLoad(); }}
      onLoad={onLoad}
      onError={() => { if (failed) onLoad(); else setFailed(true); }}
    />
  );
}

function SearchPanel({ copy, locale, categories, locations }: { readonly copy: PublicHomepageCopy; readonly locale: SupportedLocale; readonly categories: readonly PublicHomepageCategory[]; readonly locations: readonly PublicHomepageLocation[] }) {
  const [transactionType, setTransactionType] = useState<'sale' | 'rent'>('sale');
  const [propertyType, setPropertyType] = useState('');
  const [locationId, setLocationId] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const priceRangeValid = isHomepagePriceRangeValid(minPrice, maxPrice);
  const selectTransaction = (next: 'sale' | 'rent') => {
    if (next !== transactionType) { setMinPrice(''); setMaxPrice(''); }
    setTransactionType(next);
  };
  const labels = locale === 'ar'
    ? { type: 'نوع العقار', district: 'المنطقة', price: 'السعر', any: 'الكل' }
    : { type: 'Property type', district: 'District', price: 'Price', any: 'Any' };
  const searchActionLabel = locale === 'ar' ? '\u0627\u0628\u062d\u062b \u0627\u0644\u0622\u0646' : copy.searchAction;
  const locationNames = new Map(locations.map(location => [location.id, localizedText(location.name, locale) ?? location.slug] as const));
  const locationOptions = locations.map(location => ({
    value: location.id,
    label: location.parentLocationId && locationNames.has(location.parentLocationId)
      ? `${localizedText(location.name, locale) ?? location.slug} — ${locationNames.get(location.parentLocationId)}`
      : localizedText(location.name, locale) ?? location.slug
  }));

  return (
    <form className="public-homepage__search" action="/properties" method="get" aria-label={copy.searchLabel} onSubmit={event => { if (!priceRangeValid) event.preventDefault(); }}>
      <div className="public-homepage__search-tabs" role="tablist" aria-label={locale === 'ar' ? '\u0646\u0648\u0639 \u0627\u0644\u0645\u0639\u0627\u0645\u0644\u0629' : 'Transaction type'}>
        <button type="button" role="tab" aria-selected={transactionType === 'sale'} className={transactionType === 'sale' ? 'is-active' : ''} onClick={() => selectTransaction('sale')}>{copy.sale}</button>
        <button type="button" role="tab" aria-selected={transactionType === 'rent'} className={transactionType === 'rent' ? 'is-active' : ''} onClick={() => selectTransaction('rent')}>{copy.rent}</button>
      </div>
      <input type="hidden" name="transactionType" value={transactionType} readOnly />
      <input type="hidden" name="lang" value={locale} readOnly />
      <div className="public-homepage__search-row">
        <CustomSelect
          name={categories.find(category => category.id === propertyType)?.kind === 'category' ? 'propertyCategoryId' : 'propertyTypeId'}
          label={labels.type}
          placeholder={labels.type}
          value={propertyType}
          onChange={setPropertyType}
          options={categories.map(category => ({
            value: category.id,
            label: localizedText(category.name, locale) ?? category.slug
          }))}
        />
        <CustomSelect
          id="public-homepage-location"
          name="locationId"
          label={labels.district}
          placeholder={labels.district}
          value={locationId}
          onChange={setLocationId}
          ariaLabel={labels.district}
          options={locationOptions}
          disabled={locationOptions.length === 0}
        />
        {/* Kept as a non-visual compatibility field for clients that still
            submit the legacy homepage search key.  The visible district
            control above is always backed by admin-managed location ids. */}
        <input id="public-homepage-search" name="search" type="search" className="a11y-visually-hidden" tabIndex={-1} aria-hidden="true" />
        <HomepagePriceRange key={transactionType} locale={locale} transactionType={transactionType} minPrice={minPrice} maxPrice={maxPrice} onChange={(min, max) => { setMinPrice(min); setMaxPrice(max); }} />
        <label className="public-homepage__installment-filter"><input type="checkbox" name="installmentAvailable" value="true" />{locale === 'ar' ? 'متاح بالتقسيط' : 'Installments available'}</label>
        <button type="submit" disabled={!priceRangeValid}>
          <svg viewBox="0 0 20 20" focusable="false" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4 4" /></svg>
          {searchActionLabel}
        </button>
      </div>
    </form>
  );
}

function Hero({
  locale,
  copy,
  sections,
  banners,
  categories,
  locations
}: {
  readonly locale: SupportedLocale;
  readonly copy: PublicHomepageCopy;
  readonly sections: readonly PublicHomepageSection[];
  readonly banners: readonly PublicHomepageBanner[];
  readonly categories: readonly PublicHomepageCategory[];
  readonly locations: readonly PublicHomepageLocation[];
}) {
  const section = sections.find(item => item.key === 'hero');
  const slides = useMemo(() => {
    const ads = ordered(banners).filter(item => item.key.startsWith('banner_'));
    if (!ads.some(item => item.keepOriginalHero)) return ads;
    const original = banners.find(item => !item.key.startsWith('banner_') && item.presentation !== 'featured' && !item.key.startsWith('featured_') && !item.key.startsWith('banner-'));
    return [{ ...original, key: 'original_homepage_hero', order: -1, imageUrl: original?.imageUrl ?? '/assets/canonical/public/home-hero-sadat-city.png' }, ...ads];
  }, [banners]);
  const [slideKey, setSlideKey] = useState<string>();
  const [requestedKey, setRequestedKey] = useState<string>();
  const [ready, setReady] = useState<readonly string[]>([]);
  const [hidden, setHidden] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    const id = new URL(window.location.href).searchParams.get('heroAd');
    if (!id || !/^[a-f0-9]{24}$/u.test(id)) return;
    const chosen = slides.find(item => item.key.startsWith(`banner_${id}_`));
    if (chosen) setSlideKey(chosen.key);
  }, [slides]);
  const selectedIndex = slides.findIndex(item => item.key === slideKey);
  const activeIndex = selectedIndex < 0 ? 0 : selectedIndex;
  const banner = slides[activeIndex] ?? banners.find(item => item.presentation !== 'featured' && !item.key.startsWith('featured_') && !item.key.startsWith('banner-'));
  const imageKey = (item: PublicHomepageBanner | undefined) => item?.imageUrl ?? '';
  const activeImage = imageKey(banner);
  const requestedBanner = slides.find(item => item.key === requestedKey);
  // Keep loaded nodes for back navigation, without competing with the first image on initial render.
  const media = [...new Map((slides.length ? slides : [banner]).map(item => [imageKey(item), item])).entries()]
    .filter(([url]) => url === activeImage || (requestedBanner && url === imageKey(requestedBanner)) || ready.includes(url));
  const outgoingImage = useOutgoingSlide(activeImage);
  const slideKeys = slides.map(item => item.key).join(',');
  useEffect(() => {
    if (!requestedKey) return;
    const target = slides.find(item => item.key === requestedKey);
    if (!target) { setRequestedKey(undefined); return; }
    if (ready.includes(target.imageUrl ?? '')) { setSlideKey(requestedKey); setRequestedKey(undefined); }
  }, [requestedKey, ready, slides]);
  useEffect(() => {
    const preference = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : undefined;
    const updateMotion = () => setReducedMotion(preference?.matches === true);
    const updateVisibility = () => setHidden(document.hidden);
    updateMotion(); updateVisibility();
    preference?.addEventListener?.('change', updateMotion);
    document.addEventListener('visibilitychange', updateVisibility);
    return () => { preference?.removeEventListener?.('change', updateMotion); document.removeEventListener('visibilitychange', updateVisibility); };
  }, []);
  useEffect(() => {
    const keys = slideKeys.split(',');
    if (keys.length < 2 || hidden || reducedMotion) return;
    const timer = window.setTimeout(() => setRequestedKey(keys[(activeIndex + 1) % keys.length]), (banner?.displaySeconds ?? 8) * 1000);
    return () => window.clearTimeout(timer);
  }, [slideKeys, activeIndex, banner?.displaySeconds, hidden, reducedMotion]);
  const managed = banner?.key.startsWith('banner_');
  // Reserve the largest slide's copy before rotation, including unloaded images.
  // The active slide remains the only accessible title/link.
  const copySlides = (slides.length ? slides : [banner]).map(item => {
    const isAd = item?.key.startsWith('banner_');
    return {
      key: item?.key ?? 'original',
      active: item === banner,
      eyebrow: (localizedText(section?.eyebrow, locale) ?? localizedText(item?.eyebrow, locale) ?? copy.heroLabel).replace(/\u{1f3d9}\ufe0f?\s*/gu, '').trim(),
      title: ((isAd ? localizedText(item?.title, locale) : undefined) ?? localizedText(section?.title, locale) ?? localizedText(item?.title, locale) ?? copy.heroFallbackTitle).split('\n'),
      body: isAd ? localizedText(item?.body, locale) ?? '' : section ? localizedText(section.body, locale) ?? '' : localizedText(item?.body, locale) ?? copy.heroFallbackBody,
      target: isAd ? safePublicUrl(item?.targetUrl) : undefined
    };
  });

  return (
    <section id="homepage-hero" style={{ scrollMarginTop: '8rem' }} className={`public-homepage__hero${managed ? ' public-homepage__hero--advertisement' : ''}`} aria-labelledby="public-homepage-hero-title">
      <div className="public-homepage__hero-visual">
      <div className="public-homepage__hero-picture">
      <div className="public-homepage__hero-media" aria-hidden={banner?.imageUrl === undefined ? undefined : true}>
        {!ready.includes(activeImage) ? <span className="public-media-loading" aria-hidden="true" /> : null}
        {media.map(([url, item]) => <BannerMedia key={url} banner={url === activeImage ? banner : item} copy={copy} locale={locale} hidden={url !== activeImage} exiting={url === outgoingImage} onLoad={() => setReady(current => current.includes(url) ? current : [...current, url])} />)}
      </div>
      <div className="public-homepage__hero-shade" aria-hidden="true" />

      </div>
      <div className="public-homepage__hero-introduction">
      {slides.length > 1 ? <>
      <div className="public-homepage__hero-slider" dir={locale === 'ar' ? 'rtl' : 'ltr'} role="group" aria-label={locale === 'ar' ? '\u0635\u0648\u0631 \u0627\u0644\u0625\u0639\u0644\u0627\u0646' : 'Advertisement images'}>
        <button type="button" onClick={() => setRequestedKey(slides[(activeIndex + slides.length - 1) % slides.length]!.key)} aria-label={locale === 'ar' ? '\u0627\u0644\u0635\u0648\u0631\u0629 \u0627\u0644\u0633\u0627\u0628\u0642\u0629' : 'Previous image'}><CarouselArrow locale={locale} /></button>
        <button type="button" onClick={() => setRequestedKey(slides[(activeIndex + 1) % slides.length]!.key)} aria-label={locale === 'ar' ? '\u0627\u0644\u0635\u0648\u0631\u0629 \u0627\u0644\u062a\u0627\u0644\u064a\u0629' : 'Next image'}><CarouselArrow locale={locale} next /></button>
      </div>

      </> : null}
        <div className="public-homepage__hero-heading">
        <div className="public-homepage__hero-copy-stack">
        {copySlides.map(item => {
          const Title = item.active ? 'h1' : 'div';
          return <div className={`public-homepage__hero-copy${item.active ? '' : ' public-homepage__hero-copy--sizer'}`} key={item.key} aria-hidden={item.active ? undefined : true} inert={!item.active}>
        <p className="public-homepage__eyebrow">{item.eyebrow}</p>
        <Title className="public-homepage__hero-size-title" id={item.active ? 'public-homepage-hero-title' : undefined}><span>{item.title[0]}</span>{item.title.slice(1).map((line, index) => <strong key={index}>{line}</strong>)}</Title>
        <p className="public-homepage__hero-body">{item.body}</p>
        {item.target ? <a className="public-homepage__banner-cta public-homepage__hero-ad-link" href={item.target.startsWith('/') ? replaceLocaleInUrl(item.target, locale) : item.target}>{locale === 'ar' ? 'عرض الإعلان' : 'View advertisement'}</a> : null}
        </div>; })}
        </div>
        {slides.length > 1 ? (
      <div className="public-homepage__hero-dots" role="group" aria-label={locale === 'ar' ? '\u0627\u062e\u062a\u064a\u0627\u0631 \u0635\u0648\u0631\u0629 \u0627\u0644\u0628\u0627\u0646\u0631' : 'Hero image selection'}>{slides.map((item, index) => <button key={item.key} type="button" aria-pressed={index === activeIndex} aria-label={`${locale === 'ar' ? '\u0635\u0648\u0631\u0629' : 'Image'} ${index + 1}`} onClick={() => setRequestedKey(item.key)}><span /></button>)}</div>
        ) : null}
        </div>
      </div>
      <div className="public-homepage__hero-content">
        <SearchPanel copy={copy} locale={locale} categories={categories} locations={locations} />
      </div>
      </div>
    </section>
  );
}

function SectionHeading({
  eyebrow,
  title,
  action,
  id
}: {
  readonly eyebrow?: string;
  readonly title: string;
  readonly action?: ReactNode;
  readonly id?: string;
}) {
  return (
    <div className="public-homepage__section-heading">
      <div>
        {eyebrow === undefined ? null : <p className="public-homepage__eyebrow">{eyebrow}</p>}
        <h2 id={id} style={{ scrollMarginTop: '8rem' }}>{title}</h2>
      </div>
      {action}
    </div>
  );
}

function PropertyGrid({
  locale,
  copy,
  properties
}: {
  readonly locale: SupportedLocale;
  readonly copy: PublicHomepageCopy;
  readonly properties: readonly PublicHomepageProperty[];
}) {
  const rounding = useContext(PublicPriceRoundingContext);
  const listingCopy = getPublicPropertyListingCopy(locale);
  const [comparedIds, setComparedIds] = useState<readonly string[]>([]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const saved = window.localStorage.getItem('sadat-property-comparison');
    if (saved === null) return;
    try {
      const parsed: unknown = JSON.parse(saved);
      if (Array.isArray(parsed)) setComparedIds(parsed.filter((id): id is string => typeof id === 'string').slice(0, 2));
    } catch {
      window.localStorage.removeItem('sadat-property-comparison');
    }
  }, []);

  const toggleCompare = (id: string) => setComparedIds(previous => {
    const next = previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id].slice(-2);
    if (typeof window !== 'undefined') window.localStorage.setItem('sadat-property-comparison', JSON.stringify(next));
    return next;
  });

  return (
    <>
      <div className="public-homepage__property-grid">
      {properties.map(property => {
        const title = localizedText(property.name, locale) ?? property.slug;
        const features = propertyFeatures(property, locale, copy);
        const compared = comparedIds.includes(property.id);
        const sourceName = localizedText(property.sourceName, locale);
        return (
          <PropertyCard
            key={property.id}
            title={title}
            href={'/properties/' + property.slug}
            price={formatMoney(property.price, locale, rounding)}
            location={localizedText(property.locationName, locale)}
            source={<>{sourceName === undefined ? null : <span className="public-homepage__source-identity"><span className="public-homepage__source-logo"><PublicMediaImage src={property.sourceImageUrl} alt="" previewWidth={320} fallback={<span aria-hidden="true">{sourceName.trim().slice(0, 1)}</span>} /></span><span className="public-homepage__source-copy"><span>{sourceName}</span>{property.sourceType ? <small>{property.sourceType === 'developer_company' ? listingCopy.developerSource : property.sourceType === 'individual_broker' ? (locale === 'ar' ? 'مالك عقار' : 'Property owner') : listingCopy.brokerageSource}</small> : null}</span></span>}<PropertyProjectLabel name={property.projectName} url={property.projectUrl} locale={locale} /></>}
            features={features}
            image={<PublicMediaImage src={property.imageUrl} alt={title} sizes="(max-width: 700px) 94vw, (max-width: 1050px) 46vw, 400px" showLoading fallback={<span className="public-homepage__content-media-fallback" />} />}
            mediaOverlay={<PropertyViews count={property.viewCount} locale={locale} />}
            imageAlt={title}
            className="public-property-listing__card public-homepage__property-card"
            action={<button type="button" className={`public-property-listing__compare-button${compared ? ' is-selected' : ''}`} aria-pressed={compared} onClick={() => toggleCompare(property.id)}>{compared ? (locale === 'ar' ? 'تمت الإضافة' : 'Added') : listingCopy.addToCompare}</button>}
          />
        );
      })}
      </div>
      {comparedIds.length > 0 ? <aside className="public-homepage__compare-tray" aria-live="polite"><span>{listingCopy.comparisonSelected.replace('{count}', String(comparedIds.length))}</span><a href={publicPropertyComparisonUrl(comparedIds, `/compare?lang=${locale}`)}>{listingCopy.compareNow}</a><button type="button" onClick={() => { setComparedIds([]); window.localStorage.removeItem('sadat-property-comparison'); }}>{listingCopy.clearComparison}</button></aside> : null}
    </>
  );
}

function HomepageSummary({
  locale,
  metrics
}: {
  readonly locale: SupportedLocale;
  readonly metrics: readonly PublicHomepageMetric[];
}) {
  const primary = metrics[0];
  if (primary === undefined) return null;
  const secondary = (locale === 'ar' ? metrics.slice(1, 5).reverse() : metrics.slice(1, 5));

  return (
    <section className="public-homepage__summary" aria-label={localizedText(primary.title, locale) ?? primary.key} data-homepage-summary="data-backed">
      <p className="public-homepage__summary-kicker">{locale === 'ar' ? 'إحصاءات المدينة' :'City statistics'}</p>
      <h2>{localizedText(primary.title, locale) ?? primary.key}</h2>
      <strong className="public-homepage__summary-primary" dir="ltr">{new Intl.NumberFormat(locale).format(primary.value)}+</strong>
      {localizedText(primary.unit, locale) === undefined ? null : <p className="public-homepage__summary-unit">{localizedText(primary.unit, locale)}</p>}
      {primary.key === 'population' && primary.sourceUrl ? <p className="public-homepage__summary-unit"><a href={primary.sourceUrl} target="_blank" rel="noreferrer">World Population Review</a>{primary.sourceYear ? ` · ${locale === 'ar' ? 'تقدير' : 'Estimate'} ${primary.sourceYear}` : ''}</p> : null}
      <div className="public-homepage__summary-grid">
        {secondary.map(metric => (
          <article className="public-homepage__summary-item" key={metric.key}>
            <strong dir="ltr">{new Intl.NumberFormat(locale).format(metric.value)}+</strong>
            <span>{localizedText(metric.title, locale) ?? metric.key}</span>
            {metric.key === 'population' && metric.sourceUrl ? <a href={metric.sourceUrl} target="_blank" rel="noreferrer">World Population Review{metric.sourceYear ? ` · ${metric.sourceYear}` : ''}</a> : null}
          </article>
        ))}
      </div>
    </section>
  );
}

function HomepageCategoryRail({
  locale,
  copy,
  categories,
  totalPropertyCount
}: {
  readonly locale: SupportedLocale;
  readonly copy: PublicHomepageCopy;
  readonly categories: readonly PublicHomepageCategory[];
  readonly totalPropertyCount: number | undefined;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ previous: false, next: false });
  const updateEdges = useCallback(() => {
    const element = rail.current;
    if (!element) return;
    const bounds = element.getBoundingClientRect();
    const first = element.firstElementChild?.getBoundingClientRect(), last = element.lastElementChild?.getBoundingClientRect();
    const visible = (item: DOMRect | undefined) => !!item && item.left >= bounds.left - 1 && item.right <= bounds.right + 1;
    setEdges({ previous: !visible(first), next: !visible(last) });
  }, []);
  useEffect(() => {
    const element = rail.current;
    if (!element) return;
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(updateEdges);
    observer?.observe(element); updateEdges();
    return () => observer?.disconnect();
  }, [categories, updateEdges]);
  if (categories.length === 0) return null;
  const slide = (direction: number) => rail.current?.scrollBy({ left: direction * (locale === 'ar' ? -1 : 1) * rail.current.clientWidth * .8, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });

  const firstCategory = categories[0];
  const allPropertiesLabel = locale === 'ar' ? '\u0639\u0642\u0627\u0631' :'properties';
  const allPropertiesTitle = locale === 'ar' ? '\u0639\u0631\u0636 \u0627\u0644\u0643\u0644' :'View all';
  const renderCategory = (category: PublicHomepageCategory) => (
    <a className="public-homepage__category-card" href={`/properties?${category.kind === 'category' ? 'propertyCategoryId' : 'propertyTypeId'}=${encodeURIComponent(category.id)}&lang=${locale}`} key={category.id}>
      <PublicMediaImage className="public-homepage__category-image" src={categoryImageUrl(category.imageUrl)} alt="" sizes="160px" fallback={<PublicCategoryGlyph slug={category.slug} />} />
      <strong>{localizedText(category.name, locale) ?? category.slug}</strong>
      <small>{new Intl.NumberFormat(locale).format(category.propertyCount)} {allPropertiesLabel}</small>
    </a>
  );

  const title = copy.categoryTitle;
  return (
    <section className="public-homepage__category-section" aria-labelledby="public-homepage-categories">
      <SectionHeading eyebrow={copy.categoryEyebrow} id="public-homepage-categories" title={title} action={<div className="public-homepage__category-controls">{([-1, 1] as const).map(direction => <button key={direction} type="button" aria-controls="homepage-category-rail" aria-label={locale === 'ar' ? direction === 1 ? 'التصنيفات التالية' : 'التصنيفات السابقة' : direction === 1 ? 'Next categories' : 'Previous categories'} disabled={direction === 1 ? !edges.next : !edges.previous} onClick={() => slide(direction)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d={(direction === 1) === (locale === 'ar') ? 'm15 5-7 7 7 7' : 'm9 5 7 7-7 7'} /></svg></button>)}</div>} />
      <p className="public-homepage__section-description">{copy.categoryDescription}</p>
      <div id="homepage-category-rail" className="public-homepage__category-rail" ref={rail} onScroll={updateEdges} tabIndex={0} aria-label={title}>
        {firstCategory === undefined ? null : renderCategory(firstCategory)}
        <a className="public-homepage__category-card public-homepage__category-card--all" href="/properties" key="all-properties">
          <img className="public-homepage__category-image" src="/assets/sadat-real-estate-logo.png" alt="" width="636" height="557" decoding="async" loading="lazy" />
          <strong>{allPropertiesTitle}</strong>
          {totalPropertyCount === undefined ? null : <small>{new Intl.NumberFormat(locale).format(totalPropertyCount)} {allPropertiesLabel}</small>}
        </a>
        {categories.slice(1).map(renderCategory)}
      </div>
    </section>
  );
}

function PlatformCallout({ copy }: { readonly copy: PublicHomepageCopy }) {
  const contact = usePublicContact();
  const whatsapp = getWhatsAppLink(undefined, contact.whatsappNumber);
  return (
    <section className="public-homepage__platform-callout" aria-labelledby="public-homepage-platform-callout">
      <div>
        <h2 id="public-homepage-platform-callout">{copy.readyCtaTitle}</h2>
        <p>{copy.readyCtaBody}</p>
      </div>
      <a className="public-homepage__primary-action" href="/properties">{copy.browseProperties}</a>
      {whatsapp ? <a className="public-homepage__secondary-action public-homepage__whatsapp-action" href={whatsapp} target="_blank" rel="noopener noreferrer"><WhatsAppIcon />{copy.whatsappAction}</a> : null}
    </section>
  );
}

function ContentGrid({
  locale,
  copy,
  type,
  content,
  introduction
}: {
  readonly locale: SupportedLocale;
  readonly copy: PublicHomepageCopy;
  readonly type: PublicHomepageContent['type'];
  readonly content: readonly PublicHomepageContent[];
  readonly introduction?: string | undefined;
}) {
  const items = ordered(content.filter(item => item.type === type));
  if (items.length === 0) return null;
  const title = type === 'article'
    ? copy.articlesTitle
    : type === 'community'
      ? copy.communityTitle
      : type === 'about'
        ? copy.aboutTitle
        : copy.tips;
  const eyebrow = type === 'article'
    ? copy.articlesEyebrow
    : type === 'community'
      ? copy.communityEyebrow
      : type === 'about'
        ? copy.aboutEyebrow
        : undefined;
  const action = type === 'article'
    ? <a href="/articles">{copy.viewAll}</a>
    : type === 'community'
      ? <a href="/community">{copy.communityAction}</a>
      : undefined;

  return (
    <section className={`public-homepage__section public-homepage__section--content public-homepage__section--${type}`} aria-labelledby={'public-homepage-' + type}>
      <SectionHeading
        {...(eyebrow === undefined ? {} : { eyebrow })}
        id={'public-homepage-' + type}
        title={title}
        {...(action === undefined ? {} : { action })}
      />
      {introduction ? <p className="public-homepage__section-description">{introduction}</p> : null}
      <div className="public-homepage__content-grid">
        {items.map(item => {
          const body = localizedText(item.body, locale);
          if (type === 'tip') return <TipCard imageUrl={item.imageUrl} key={item.key} title={localizedText(item.title, locale) ?? item.key} body={body ?? ''} />;
          const bodyLines = body?.split('\n').filter(Boolean) ?? [];
          const contentType = type === 'community'
            ? item.category === 'question' ? copy.communityQuestion : copy.communityExperience
            : type === 'about'
              ? copy.aboutEyebrow
              : type === 'article'
                ? title
                : title;
          const communityTitle = bodyLines[0] ?? localizedText(item.title, locale) ?? item.key;
          const communityBody = bodyLines.slice(1).join('\n');
          return (
            <article className="public-homepage__content-card" key={item.key}>
              {type === 'community' ? <>
                <div className="public-homepage__community-header">
                  <div className="public-homepage__community-author">
                    {item.imageUrl === undefined ? null : <PublicMediaImage src={item.imageUrl} alt={localizedText(item.title, locale) ?? item.key} fallback={<span className="public-homepage__content-media-fallback" />} />}
                    <div>
                      <h3>{localizedText(item.title, locale) ?? item.key}</h3>
                    </div>
                  </div>
                  <p className="public-homepage__content-type">{contentType}</p>
                </div>
                <h4 className="public-homepage__community-title">{item.targetUrl ? <a href={replaceLocaleInUrl(item.targetUrl, locale)}>{communityTitle}</a> : communityTitle}</h4>
                {communityBody === '' ? null : <p className="public-homepage__community-body">{communityBody}</p>}

              </> : type === 'article' ? <>
                <div className="public-homepage__article-media">
                  {item.imageUrl === undefined ? <span className="public-homepage__content-media-fallback" /> : <PublicMediaImage src={item.imageUrl} alt={localizedText(item.title, locale) ?? item.key} fallback={<span className="public-homepage__content-media-fallback" />} />}
                  <p className="public-homepage__content-type">{contentType}</p>
                </div>
                <div className="public-homepage__article-body">
                  <h3><a className="public-homepage__article-link" href={replaceLocaleInUrl(item.targetUrl ?? '/articles', locale)}>{localizedText(item.title, locale) ?? item.key}</a></h3>
                  {bodyLines[0] === undefined ? null : <p>{bodyLines[0]}</p>}
                  <a href={replaceLocaleInUrl(item.targetUrl ?? '/articles', locale)}>{copy.readMore}</a>
                </div>
              </> : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function HomepageAbout({ locale, copy, content, section }: { readonly locale: SupportedLocale; readonly copy: PublicHomepageCopy; readonly content: readonly PublicHomepageContent[]; readonly section?: PublicHomepageSection | undefined }) {
  const item = content.find(c => c.type === 'about');
  if (item === undefined) return null;
  const body = localizedText(item.body, locale);
  const bodyLines = body?.split('\n').filter(Boolean) ?? [];
  const aboutPointLines = bodyLines.slice(1);
  const aboutPoints = [] as Array<{ readonly title: string; readonly detail: string | undefined }>;
  for (let index = 0; index < aboutPointLines.length; index += 2) {
    const pointTitle = aboutPointLines[index];
    if (pointTitle === undefined) continue;
    aboutPoints.push({ title: pointTitle, detail: aboutPointLines[index + 1] });
  }

  // Fallback points if empty
  if (aboutPoints.length === 0) {
    if (locale === 'ar') {
      aboutPoints.push({ title: 'موثوقية تامة', detail: 'كل عقار يتحقق منه' });
      aboutPoints.push({ title: 'سرعة الرد', detail: 'متعاون 7 أيام' });
      aboutPoints.push({ title: 'خبرة واسعة', detail: '15 عاماً في السوق' });
      aboutPoints.push({ title: 'أفضل الأسعار', detail: 'مباشرة من المالك' });
    } else {
      aboutPoints.push({ title: 'Total Reliability', detail: 'Every property is verified' });
      aboutPoints.push({ title: 'Fast Response', detail: 'Available 7 days' });
      aboutPoints.push({ title: 'Vast Experience', detail: '15 years in market' });
      aboutPoints.push({ title: 'Best Prices', detail: 'Direct from owner' });
    }
  }

  const icons = [
    <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true" key="0"><path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm-2 16l-4-4 1.41-1.41L10 14.17l6.59-6.59L18 9l-8 8z" fill="currentColor"/></svg>,
    <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true" key="1"><path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z" fill="currentColor"/></svg>,
    <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true" key="2"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z" fill="currentColor"/></svg>,
    <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true" key="3"><path d="M11.8 10.9c-2.27-.59-3-1.2-3-2.15 0-1.09 1.01-1.85 2.7-1.85 1.78 0 2.44.85 2.5 2.1h2.21c-.07-1.72-1.12-3.3-3.21-3.81V3h-3v2.16c-1.94.42-3.5 1.68-3.5 3.61 0 2.31 1.91 3.46 4.7 4.13 2.5.6 3 1.48 3 2.41 0 .69-.49 1.79-2.7 1.79-2.06 0-2.87-.92-2.98-2.1h-2.2c.12 2.19 1.76 3.42 3.68 3.83V21h3v-2.15c1.95-.37 3.5-1.5 3.5-3.55 0-2.84-2.43-3.81-4.7-4.4z" fill="currentColor"/></svg>
  ];

  return (
    <section className="public-homepage__section public-homepage__section--about" aria-labelledby="public-homepage-about">
      <div className="public-homepage__about-content">
        <p className="public-homepage__eyebrow">{copy.aboutEyebrow}</p>
        <h2 id="public-homepage-about" style={{ scrollMarginTop: '8rem' }} className="public-homepage__about-title">{localizedText(section?.title ?? item.title, locale) ?? item.key}</h2>
        {(section ? localizedText(section.body, locale) : bodyLines[0]) && <p className="public-homepage__about-body">{section ? localizedText(section.body, locale) : bodyLines[0]}</p>}
        <div className="public-homepage__about-grid">
          {aboutPoints.map((point, i) => (
            <div className="public-homepage__about-feature" key={point.title}>
              <span className="public-homepage__about-icon">{icons[i % 4]}</span>
              <div className="public-homepage__about-feature-text">
                <strong>{point.title}</strong>
                {point.detail && <span>{point.detail}</span>}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="public-homepage__about-media">
        <PublicMediaImage src={item.imageUrl ?? '/assets/canonical/public/home-hero-sadat-city.png'} alt={locale === 'ar' ? 'نظرة على المناطق السكنية والعقارات' : 'Residential neighborhoods and properties'} fallback={<img src="/assets/canonical/public/home-hero-sadat-city.png" alt={locale === 'ar' ? 'نظرة على المناطق السكنية والعقارات' : 'Residential neighborhoods and properties'} loading="lazy" decoding="async" />} />
      </div>
    </section>
  );
}

function BannerGrid({
  locale,
  banners
}: {
  readonly locale: SupportedLocale;
  readonly copy: PublicHomepageCopy;
  readonly banners: readonly PublicHomepageBanner[];
}) {
  const carouselBanners = useMemo(() => ordered(banners).filter(item => item.presentation === 'featured'), [banners]);
  const [activeIndex, setActiveIndex] = useState(0);
  const selectedFromLink = useRef(false);
  useEffect(() => {
    if (selectedFromLink.current) return;
    const id = new URL(window.location.href).searchParams.get('featuredAd');
    if (!id || !/^[a-f0-9]{24}$/u.test(id)) return;
    const index = carouselBanners.findIndex(item => item.key.startsWith(`featured_${id}_`));
    if (index < 0) return;
    selectedFromLink.current = true;
    setActiveIndex(index);
    document.getElementById('homepage-featured')?.scrollIntoView?.({ block: 'start' });
  }, [carouselBanners]);
  useEffect(() => { setActiveIndex(index => Math.min(index, Math.max(0, carouselBanners.length - 1))); }, [carouselBanners.length]);

  useEffect(() => {
    if (carouselBanners.length < 2) return;
    const timer = setTimeout(() => {
      setActiveIndex(index => (index + 1) % carouselBanners.length);
    }, FEATURED_CARD_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [carouselBanners.length, activeIndex]);

  const banner = carouselBanners[activeIndex] ?? carouselBanners[0];
  if (banner === undefined) return null;
  const previousLabel = locale === 'ar' ? 'الإعلان السابق' : 'Previous banner';
  const nextLabel = locale === 'ar' ? 'الإعلان التالي' : 'Next banner';

  return (
    <section
      id="homepage-featured" className="public-homepage__section public-homepage__section--banners"
      aria-label={locale === 'ar' ? 'الإعلانات المميزة' : 'Featured promotions'}
    >
      <div className="public-homepage__banner-card">
        <div className="public-homepage__banner-slide" key={banner.key}><FeaturedCard banner={banner} locale={locale} /></div>
        {carouselBanners.length > 1 ? <>
        <button
          className="public-homepage__banner-control public-homepage__banner-control--previous"
          type="button"
          aria-label={previousLabel}
          onClick={() => setActiveIndex(index => (index - 1 + carouselBanners.length) % carouselBanners.length)}
          disabled={carouselBanners.length < 2}
        >
          <CarouselArrow locale={locale} />
        </button>
        <button
          className="public-homepage__banner-control public-homepage__banner-control--next"
          type="button"
          aria-label={nextLabel}
          onClick={() => setActiveIndex(index => (index + 1) % carouselBanners.length)}
          disabled={carouselBanners.length < 2}
        >
          <CarouselArrow locale={locale} next />
        </button>
        </> : null}
      </div>
      {carouselBanners.length > 1 ? <div className="public-homepage__banner-dots" role="group" aria-label={locale === 'ar' ? 'اختيار الإعلان' : 'Banner selection'}>
        {carouselBanners.map((item, index) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={index === activeIndex}
            aria-label={`${locale === 'ar' ? 'الإعلان' : 'Slide'} ${index + 1}`}
            className={`public-homepage__banner-dot${index === activeIndex ? ' is-active' : ''}`}
            onClick={() => setActiveIndex(index)}
          ><span /></button>
        ))}
      </div> : null}
    </section>
  );
}

function HomepageContent({
  locale,
  copy,
  data
}: {
  readonly locale: SupportedLocale;
  readonly copy: PublicHomepageCopy;
  readonly data: PublicHomepageData;
}) {
  const sections = ordered(data.sections);
  const [requestSent, setRequestSent] = useState(false);
  useEffect(() => { if (!requestSent) return; const timer = window.setTimeout(() => setRequestSent(false), 10000); return () => clearTimeout(timer); }, [requestSent]);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('notice') !== 'ad-request-sent') return;
    setRequestSent(true);
    url.searchParams.delete('notice');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);
  const sectionText = (key: string, field: 'title' | 'body') => localizedText(sections.find(item => item.key === key)?.[field], locale);
  const sectionCopy = { ...copy, propertiesTitle: sectionText('featured_properties', 'title') ?? copy.propertiesTitle, articlesTitle: sectionText('articles', 'title') ?? copy.articlesTitle, communityTitle: sectionText('community', 'title') ?? copy.communityTitle, tips: sectionText('tips', 'title') ?? copy.tips };
  const content = data.content;
  const categories = data.categories;
  const locations = data.locations ?? [];
  return (
    <div className="public-homepage__content">
      <Hero locale={locale} copy={copy} sections={sections} banners={data.banners} categories={categories} locations={locations} />
      <BannerGrid locale={locale} copy={copy} banners={data.banners} />
      <HomepageSummary locale={locale} metrics={data.metrics} />
      {requestSent ? <div className="public-homepage__request-success"><Toast open tone="success" title={locale === 'ar' ? 'تم إرسال طلبك بنجاح' : 'Request sent successfully'} message={locale === 'ar' ? 'ستراجع الإدارة طلبك وتتواصل معك.' : 'Administration will review your request and contact you.'} action={<a href={`/provider/ads?lang=${locale}`}>{locale === 'ar' ? 'متابعة طلباتي' : 'Track my requests'}</a>} onDismiss={() => setRequestSent(false)} dismissLabel={locale === 'ar' ? 'إغلاق رسالة النجاح' : 'Dismiss success message'} /></div> : null}
      <HomepageCategoryRail locale={locale} copy={copy} categories={categories} totalPropertyCount={data.totalPropertyCount} />
      {data.properties.length === 0 ? null : (
        <section className="public-homepage__section public-homepage__section--properties" aria-labelledby="public-homepage-properties">
          <SectionHeading eyebrow={copy.propertiesEyebrow} id="public-homepage-properties" title={sectionCopy.propertiesTitle} action={<a href="/properties">{copy.viewAll}</a>} />
          {sectionText('featured_properties', 'body') ? <p className="public-homepage__section-description">{sectionText('featured_properties', 'body')}</p> : null}
          <PropertyGrid locale={locale} copy={copy} properties={data.properties.slice(0, 3)} />
        </section>
      )}
      <ContentGrid locale={locale} copy={sectionCopy} type="article" content={content} introduction={sectionText('articles', 'body')} />
      <ContentGrid locale={locale} copy={sectionCopy} type="community" content={content} introduction={sectionText('community', 'body')} />
      <ContentGrid locale={locale} copy={sectionCopy} type="tip" content={content} introduction={sectionText('tips', 'body')} />
      <HomepageAbout locale={locale} copy={copy} content={content} section={sections.find(item => item.key === 'about')} />
      <PlatformCallout copy={copy} />
      <PublicSiteFooter locale={locale} description={copy.footerDescription} />
    </div>
  );
}

function StateNotice({
  state,
  copy,
  onRetry
}: {
  readonly state: Exclude<PublicHomepageViewState, 'success'>;
  readonly copy: PublicHomepageCopy;
  readonly onRetry: () => void;
}) {
  const text = stateCopy(state, copy);
  return (
    <UxStateView className="public-homepage__state" state={state} title={text.title} message={text.body} retryLabel={copy.retryLabel} onRetry={onRetry}>
      {state === 'empty' ? <button type="button" onClick={onRetry}>{copy.retryLabel}</button> : null}
      {state === 'error' ? <button type="button" onClick={onRetry}>{copy.retryLabel}</button> : null}
      {state === 'permission' ? <a className="public-homepage__state-link" href="/">{copy.permissionLink}</a> : null}
    </UxStateView>
  );
}

export function PublicHomepage({ locale, authenticatedRole, initialData, initialState = 'loading', load = defaultPublicHomepageLoader }: PublicHomepageProps) {
  const copy = getPublicHomepageCopy(locale);
  const initialView = initialData === undefined
    ? initialState
    : isHomepageEmpty(initialData) ? 'empty' : 'success';
  const [data, setData] = useState<PublicHomepageData | undefined>(initialData);
  const [view, setView] = useState<PublicHomepageViewState>(initialView);
  const [attempt, setAttempt] = useState(0);
  const [applicationSubmitted, setApplicationSubmitted] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('providerApplication') !== 'submitted') return;
    setApplicationSubmitted(true); url.searchParams.delete('providerApplication');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    const timer = window.setTimeout(() => setApplicationSubmitted(false), 10000);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (view !== 'success' || !data || !window.location.hash) return;
    let id: string;
    try { id = decodeURIComponent(window.location.hash.slice(1)); } catch { return; }
    const frame = requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView?.({ block: 'start', behavior: 'instant' }));
    return () => cancelAnimationFrame(frame);
  }, [view, Boolean(data)]);

  useEffect(() => {
    if (initialData !== undefined && attempt === 0) return;
    const controller = new AbortController();
    setView('loading');
    void load(controller.signal)
      .then(nextData => {
        if (controller.signal.aborted) return;
        setData(nextData);
        setView(isHomepageEmpty(nextData) ? 'empty' : 'success');
      })
      .catch(error => {
        if (controller.signal.aborted || (error instanceof ApiClientError && error.code === 'ABORTED')) return;
        setView(errorState(error));
      });
    return () => controller.abort();
  }, [attempt, initialData, load]);

  useEffect(() => {
    if (view !== 'success') return;
    const controller = new AbortController();
    let pending = false;
    const refreshHomepage = async () => {
      if (pending || document.visibilityState === 'hidden') return;
      pending = true;
      try {
        const next = await load(controller.signal);
        if (!controller.signal.aborted) setData(next);
      } catch { /* Keep the current page and search entries on a temporary failure. */ }
      finally { pending = false; }
    };
    const timer = window.setInterval(() => { void refreshHomepage(); }, 30_000);
    const onVisible = () => { void refreshHomepage(); };
    window.addEventListener('focus', onVisible);
    window.addEventListener('sadat:homepage-refresh', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      controller.abort(); window.clearInterval(timer);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('sadat:homepage-refresh', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load, view]);

  const retry = () => setAttempt(value => value + 1);

  return (
    <div className="public-homepage" data-page="public-home" data-homepage-state={view}>
      <PublicSiteHeader locale={locale} copy={copy} authenticatedRole={authenticatedRole} />
      {applicationSubmitted ? <div className="public-homepage__request-success"><Toast open tone="success" title={locale === 'ar' ? 'تم إرسال طلب حسابك بنجاح' : 'Account application sent'} message={locale === 'ar' ? 'سنراجع البيانات والمستندات ونبلغك بالنتيجة.' : 'We will review your details and documents and notify you.'} action={<a href={`/provider-application/status?lang=${locale}`}>{locale === 'ar' ? 'متابعة حالة الطلب' : 'Track application status'}</a>} onDismiss={() => setApplicationSubmitted(false)} dismissLabel={locale === 'ar' ? 'إغلاق رسالة النجاح' : 'Dismiss success message'} /></div> : null}
      {view === 'success' && data !== undefined ? (
        <HomepageContent locale={locale} copy={copy} data={data} />
      ) : view === 'success' ? (
        <StateNotice state="empty" copy={copy} onRetry={retry} />
      ) : (
        <StateNotice state={view} copy={copy} onRetry={retry} />
      )}
    </div>
  );
}
