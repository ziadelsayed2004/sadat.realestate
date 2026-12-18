import { attachPublicPropertyCovers } from '../media/public-cover.js';
import { unexpiredPropertyFilter } from '../settings/property-policy.js';
import { visiblePublicOrganizations } from '../public/identity.js';
import { createProviderVisibilityReader, directoryIdentityVisible } from '../provider/visibility.js';
import { Types, type Connection } from 'mongoose';
import { z } from 'zod';
import {
  localizedTextSchema, organizationSlugSchema, publicOrganizationCardSchema,
  publicOrganizationDirectoryQuerySchema, publicOrganizationListDataSchema,
  publicOrganizationProfileSchema, publicOrganizationProjectSchema,
  publicOrganizationPropertySchema, publicOrganizationStatsSchema,
  type PublicOrganizationDirectoryQuery, type PublicOrganizationListData, type PublicOrganizationProfile
} from '@sadat-real-estate/contracts';

export interface PublicOrganizationProjectSource { id: string; slug: string; name: unknown; imageUrl?: string; imageFit?: 'cover' | 'contain'; description?: unknown; website?: string; locationName?: unknown; statusLabel?: unknown; projectType?: unknown; unitCount?: number; areaLabel?: unknown; priceLabel?: unknown; deliveryLabel?: unknown; sortOrder?: number; status: string }
export interface PublicOrganizationPropertySource { id: string; slug: string; kind: string; name: unknown; imageUrl?: string; transactionType: string; projectId?: string; status: string; active: boolean }
export interface PublicOrganizationSource { id: string; providerId: string; kind: string; slug: string; name: unknown; imageUrl?: string; coverFit?: 'cover' | 'contain'; logoUrl?: string; locations?: unknown[]; description?: unknown; activeAreas?: unknown[]; projectTypes?: unknown[]; propertyTypes?: unknown[]; paymentPlans?: unknown[]; totalUnits?: number; availableUnits?: number; soldUnits?: number; reservedUnits?: number; activeAreaCount?: number; lastUpdated?: string; contactPhone?: string; whatsappUrl?: string; contactAddress?: string; directoryOrder?: number; status: string; providerStatus: string; projects: PublicOrganizationProjectSource[]; properties: PublicOrganizationPropertySource[] }
export interface PublicOrganizationRepository { list(query: PublicOrganizationDirectoryQuery): Promise<{ items: PublicOrganizationSource[]; total: number }>; findBySlug(slug: string): Promise<PublicOrganizationSource | null> }

// A translation can be cleared without invalidating the other language.
const readableText = z.preprocess(value => {
  if (!value || typeof value !== 'object') return value;
  const { ar, en } = value as { ar?: unknown; en?: unknown };
  return {
    ...(typeof ar === 'string' && ar.trim() ? { ar } : {}),
    ...(typeof en === 'string' && en.trim() ? { en } : {})
  };
}, localizedTextSchema);
const optionalText = readableText.optional().catch(undefined);
const textList = (limit: number) => z.array(optionalText)
  .transform(values => values.filter(value => value !== undefined).slice(0, limit)).optional();

const cardFields = publicOrganizationCardSchema.shape;
const cardReader = publicOrganizationCardSchema.strip().extend({
  name: readableText, description: optionalText, locations: textList(8),
  imageUrl: cardFields.imageUrl.catch(undefined), logoUrl: cardFields.logoUrl.catch(undefined),
  coverFit: cardFields.coverFit.catch(undefined)
});
const identity = cardReader.pick({ id: true, kind: true, slug: true, name: true });
const projectFields = publicOrganizationProjectSchema.shape;
const projectReader = publicOrganizationProjectSchema.strip().extend({
  name: readableText, description: optionalText, locationName: optionalText, statusLabel: optionalText,
  projectType: optionalText, areaLabel: optionalText, priceLabel: optionalText, deliveryLabel: optionalText,
  imageUrl: projectFields.imageUrl.catch(undefined), imageFit: projectFields.imageFit.catch(undefined),
  website: projectFields.website.catch(undefined),
  unitCount: projectFields.unitCount.catch(undefined)
});
const propertyReader = publicOrganizationPropertySchema.strip().extend({
  name: readableText,
  imageUrl: publicOrganizationPropertySchema.shape.imageUrl.catch(undefined),
  projectId: publicOrganizationPropertySchema.shape.projectId.catch(undefined)
});

const fields = publicOrganizationProfileSchema.shape;
const stats = publicOrganizationStatsSchema.shape;
const profileReader = publicOrganizationProfileSchema.strip().extend({
  activeAreas: textList(8),
  projectTypes: textList(8), propertyTypes: textList(12), paymentPlans: textList(8),
  contactPhone: fields.contactPhone.catch(undefined), contactAddress: fields.contactAddress.catch(undefined),
  whatsappUrl: fields.whatsappUrl.catch(undefined),
  stats: publicOrganizationStatsSchema.extend({
    totalUnits: stats.totalUnits.catch(undefined), availableUnits: stats.availableUnits.catch(undefined),
    soldUnits: stats.soldUnits.catch(undefined), reservedUnits: stats.reservedUnits.catch(undefined),
    activeAreas: stats.activeAreas.catch(undefined), lastUpdated: stats.lastUpdated.catch(undefined)
  })
});

function publicCompany(source: PublicOrganizationSource) {
  if (source.status !== 'approved' || source.providerStatus !== 'approved') return null;
  // Project edits can store a cleared description as null. Validate each child
  // independently so one incomplete record cannot turn the entire profile into a 404.
  const projects = [...new Map(source.projects.map(value => [value.id, value])).values()]
    .filter(value => value.status === 'published')
    .sort((a, b) => (a.sortOrder !== undefined || b.sortOrder !== undefined
      ? (a.sortOrder ?? Number.MAX_SAFE_INTEGER) - (b.sortOrder ?? Number.MAX_SAFE_INTEGER)
      : a.slug.localeCompare(b.slug, 'en')) || a.id.localeCompare(b.id, 'en'))
    .flatMap(value => {
      const parsed = projectReader.safeParse(value);
      return parsed.success ? [parsed.data] : [];
    }).slice(0, 1000);
  const properties = [...new Map(source.properties.map(value => [value.id, value])).values()]
    .filter(value => value.status === 'published' && value.active)
    .flatMap(value => {
      const parsed = propertyReader.safeParse(value);
      return parsed.success ? [parsed.data] : [];
    })
    .sort((a, b) => a.slug.localeCompare(b.slug, 'en') || a.id.localeCompare(b.id, 'en'))
    .slice(0, 1000);

  const card = cardReader.safeParse({
    ...source, verified: true, projectCount: projects.length, propertyCount: properties.length
  });
  return card.success ? { card: card.data, projects, properties } : null;
}

function publicProfile(source: PublicOrganizationSource): PublicOrganizationProfile | null {
  const company = publicCompany(source);
  if (!company) return null;
  const { card, projects, properties } = company;
  return profileReader.parse({
    ...source, ...card, projects, properties,
    stats: {
      publishedProjects: projects.length, availableProperties: properties.length,
      saleProperties: properties.filter(value => value.transactionType === 'sale').length,
      rentalProperties: properties.filter(value => value.transactionType === 'rent').length,
      ...(source.totalUnits !== undefined ? { totalUnits: source.totalUnits } : {}),
      ...(source.availableUnits !== undefined ? { availableUnits: source.availableUnits } : {}),
      ...(source.soldUnits !== undefined ? { soldUnits: source.soldUnits } : {}),
      ...(source.reservedUnits !== undefined ? { reservedUnits: source.reservedUnits } : {}),
      ...(source.activeAreaCount !== undefined ? { activeAreas: source.activeAreaCount } : {}),
      ...(source.lastUpdated ? { lastUpdated: source.lastUpdated } : {})
    }
  });
}

export function createPublicOrganizationService(dependencies: { repository: PublicOrganizationRepository }) {
  return {
    async list(unparsedQuery: unknown): Promise<PublicOrganizationListData> {
      const query = publicOrganizationDirectoryQuerySchema.parse(unparsedQuery);
      const result = await dependencies.repository.list(query);
      const items = result.items.flatMap(source => {
        const company = publicCompany(source);
        return company ? [{ source, card: company.card }] : [];
      });
      const ordered = [...items].sort((left, right) => {
        if (query.sort === 'slug' && query.direction === 'asc' && (left.source.directoryOrder !== undefined || right.source.directoryOrder !== undefined)) {
          const leftOrder = left.source.directoryOrder ?? Number.MAX_SAFE_INTEGER;
          const rightOrder = right.source.directoryOrder ?? Number.MAX_SAFE_INTEGER;
          return leftOrder - rightOrder || left.card.slug.localeCompare(right.card.slug, 'en') || left.card.id.localeCompare(right.card.id, 'en');
        }
        const leftKey = query.sort === 'name' ? (left.card.name.en ?? left.card.name.ar ?? '') : left.card.slug;
        const rightKey = query.sort === 'name' ? (right.card.name.en ?? right.card.name.ar ?? '') : right.card.slug;
        const comparison = leftKey.localeCompare(rightKey, 'en') || left.card.slug.localeCompare(right.card.slug, 'en') || left.card.id.localeCompare(right.card.id, 'en');
        return query.direction === 'asc' ? comparison : -comparison;
      }).map(value => value.card);
      return publicOrganizationListDataSchema.parse({ items: ordered, page: query.page, limit: query.limit, total: result.total - (result.items.length - items.length) });
    },
    async get(unparsedSlug: unknown): Promise<PublicOrganizationProfile | null> {
      const slug = organizationSlugSchema.parse(unparsedSlug);
      const source = await dependencies.repository.findBySlug(slug);
      return source ? publicProfile(source) : null;
    }
  };
}

type Row = Record<string, unknown>;
function id(value: unknown): string | undefined { if (typeof value === 'string') return value; if (value && typeof value === 'object' && typeof (value as { toHexString?: () => string }).toHexString === 'function') return (value as { toHexString: () => string }).toHexString(); return undefined; }
function organization(row: Row, projects: PublicOrganizationProjectSource[], properties: PublicOrganizationPropertySource[], providerStatus: string): PublicOrganizationSource | null { const rowId = id(row._id); const providerId = id(row.providerId); if (!rowId || !providerId || typeof row.kind !== 'string' || typeof row.slug !== 'string' || row.name === undefined || typeof row.status !== 'string') return null; return { id: rowId, providerId, kind: row.kind, slug: row.slug, name: row.name, ...(['cover', 'contain'].includes(String(row.coverFit)) ? { coverFit: row.coverFit as 'cover' | 'contain' } : {}), ...(typeof row.imageUrl === 'string' ? { imageUrl: row.imageUrl } : {}), ...(typeof row.logoUrl === 'string' ? { logoUrl: row.logoUrl } : {}), ...(Array.isArray(row.locations) ? { locations: row.locations } : {}), ...(row.description !== undefined ? { description: row.description } : {}), ...(Array.isArray(row.activeAreas) ? { activeAreas: row.activeAreas } : {}), ...(Array.isArray(row.projectTypes) ? { projectTypes: row.projectTypes } : {}), ...(Array.isArray(row.propertyTypes) ? { propertyTypes: row.propertyTypes } : {}), ...(Array.isArray(row.paymentPlans) ? { paymentPlans: row.paymentPlans } : {}), ...(typeof row.totalUnits === 'number' ? { totalUnits: row.totalUnits } : {}), ...(typeof row.availableUnits === 'number' ? { availableUnits: row.availableUnits } : {}), ...(typeof row.soldUnits === 'number' ? { soldUnits: row.soldUnits } : {}), ...(typeof row.reservedUnits === 'number' ? { reservedUnits: row.reservedUnits } : {}), ...(typeof row.activeAreaCount === 'number' ? { activeAreaCount: row.activeAreaCount } : {}), ...(typeof row.lastUpdated === 'string' ? { lastUpdated: row.lastUpdated } : {}), ...(typeof row.contactPhone === 'string' ? { contactPhone: row.contactPhone } : {}), ...(typeof row.whatsappUrl === 'string' ? { whatsappUrl: row.whatsappUrl } : {}), ...(typeof row.contactAddress === 'string' ? { contactAddress: row.contactAddress } : {}), ...(typeof row.directoryOrder === 'number' ? { directoryOrder: row.directoryOrder } : {}), status: row.status, providerStatus, projects, properties }; }
function mapProject(row: Row): PublicOrganizationProjectSource | null { const rowId = id(row._id); return rowId && typeof row.slug === 'string' && row.name !== undefined && typeof row.status === 'string' ? { id: rowId, slug: row.slug, name: row.name, ...(['cover', 'contain'].includes(String(row.imageFit)) ? { imageFit: row.imageFit as 'cover' | 'contain' } : {}), ...(typeof row.imageUrl === 'string' ? { imageUrl: row.imageUrl } : {}), ...(row.description !== undefined ? { description: row.description } : {}), ...(typeof row.website === 'string' ? { website: row.website } : {}), ...(row.locationName !== undefined ? { locationName: row.locationName } : {}), ...(row.statusLabel !== undefined ? { statusLabel: row.statusLabel } : {}), ...(row.projectType !== undefined ? { projectType: row.projectType } : {}), ...(typeof row.unitCount === 'number' ? { unitCount: row.unitCount } : {}), ...(row.areaLabel !== undefined ? { areaLabel: row.areaLabel } : {}), ...(row.priceLabel !== undefined ? { priceLabel: row.priceLabel } : {}), ...(row.deliveryLabel !== undefined ? { deliveryLabel: row.deliveryLabel } : {}), ...(typeof row.sortOrder === 'number' ? { sortOrder: row.sortOrder } : {}), status: row.status } : null; }
function mapProperty(row: Row): PublicOrganizationPropertySource | null { const rowId = id(row._id); const projectId = id(row.projectId); return rowId && typeof row.slug === 'string' && typeof row.kind === 'string' && row.name !== undefined && typeof row.transactionType === 'string' && typeof row.status === 'string' && typeof row.active === 'boolean' ? { id: rowId, slug: row.slug, kind: row.kind, name: row.name, ...(typeof row.imageUrl === 'string' ? { imageUrl: row.imageUrl } : {}), transactionType: row.transactionType, ...(projectId ? { projectId } : {}), status: row.status, active: row.active } : null; }

function escapedSearch(value: string): RegExp {
  return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'i');
}


export function createMongoosePublicOrganizationRepository(connection: Connection): PublicOrganizationRepository {
  const organizations = connection.collection('organizations'); const profiles = connection.collection('provider_profiles'); const projects = connection.collection('projects'); const properties = connection.collection('properties');
  async function hydrate(row: Row, direct = false): Promise<PublicOrganizationSource | null> { const providerId = id(row.providerId); if (!providerId) return null; const visibility = await createProviderVisibilityReader(connection).read(providerId); if (!(directoryIdentityVisible(visibility) || direct && row.kind === 'brokerage_office' && visibility.publicIdentity) || !visibility.accountId || row.kind !== visibility.providerType) return null;  const provider = await profiles.findOne({ $or: [{ _id: new Types.ObjectId(providerId) }, { userId: new Types.ObjectId(visibility.accountId) }], status: 'approved' }, { projection: { _id: 1, status: 1 } }); if (!provider || typeof provider.status !== 'string') return null; const organizationId = id(row._id); if (!organizationId) return null; const application = await connection.collection('provider_applications').findOne({ userId: new Types.ObjectId(visibility.accountId), status: 'approved' }, { projection: { _id: 1 } }); const owners = [...new Set([providerId, visibility.accountId, id(provider._id), id(application?._id)].filter((value): value is string => Boolean(value)))];
const linked = { $or: [{ organizationId: { $in: [new Types.ObjectId(organizationId), organizationId] } }, { organizationId: null, providerId: { $in: [...owners, ...owners.map(value => new Types.ObjectId(value))] } }] };
const [projectRows, propertyRows] = await Promise.all([projects.find({ ...linked, status: 'published' }, { projection: { _id: 1, slug: 1, name: 1, imageUrl: 1, imageFit: 1, description: 1, website: 1, locationName: 1, statusLabel: 1, projectType: 1, unitCount: 1, areaLabel: 1, priceLabel: 1, deliveryLabel: 1, status: 1 } }).sort({ slug: 1, _id: 1 }).limit(1000).toArray(), properties.find({ ...linked, status: 'published', active: true, ...unexpiredPropertyFilter() }, { projection: { _id: 1, slug: 1, kind: 1, name: 1, imageUrl: 1, transactionType: 1, projectId: 1, status: 1, active: 1 } }).sort({ slug: 1, _id: 1 }).limit(1000).toArray()]); const embeddedProjects = Array.isArray(row.profileProjects) ? row.profileProjects.filter(value => value && typeof value === 'object').map(value => value as Row).flatMap(value => { const mapped = mapProject(value); return mapped ? [mapped] : []; }) : []; const embeddedProperties = Array.isArray(row.profileProperties) ? row.profileProperties.filter(value => value && typeof value === 'object').map(value => value as Row).flatMap(value => { const mapped = mapProperty(value); return mapped ? [mapped] : []; }) : []; const coveredProperties = await attachPublicPropertyCovers(connection, propertyRows);
const picture = row.imageUrl ?? row.logoUrl ?? projectRows.find(project => project.imageUrl)?.imageUrl ?? coveredProperties.find(property => property.imageUrl)?.imageUrl;
const publicRow = { ...(visibility.contact ? row : { ...row, contactPhone: undefined, whatsappUrl: undefined, contactAddress: undefined }), ...(picture ? { imageUrl: picture } : {}) }; return organization(publicRow, [...embeddedProjects, ...projectRows.flatMap(value => { const mapped = mapProject(value as Row); return mapped ? [mapped] : []; })], [...embeddedProperties, ...coveredProperties.flatMap(value => { const mapped = mapProperty(value as Row); return mapped ? [mapped] : []; })], provider.status); }
  return {
    async list(query) {
      const filter: Row = { status: 'approved', directoryVisible: { $ne: false } };
      if (query.kind) filter.kind = query.kind;
      if (query.search) {
        const pattern = escapedSearch(query.search);
        filter.$or = ['name.ar', 'name.en', 'slug'].map(field => ({ [field]: pattern }));
      }
      const direction = query.direction === 'asc' ? 1 : -1;
      const sort: Record<string, 1 | -1> = query.sort === 'name'
        ? { 'name.en': direction, slug: 1, _id: 1 }
        : { slug: direction, _id: 1 };
      const rows = await organizations.find(filter).sort(sort).limit(2000).toArray();
      // Count and paginate only identifiable companies. Loading projects and
      // properties remains bounded to the requested page.
      const candidates = rows.filter(row => identity.safeParse({
        id: id(row._id), kind: row.kind, slug: row.slug, name: row.name
      }).success);
      const visibleRows = await visiblePublicOrganizations(connection, candidates, 'directory');
      const pageRows = visibleRows.slice((query.page - 1) * query.limit, query.page * query.limit);
      const items = (await Promise.all(pageRows.map(row => hydrate(row)))).filter(value => value !== null);
      return { items, total: visibleRows.length - (pageRows.length - items.length) };
    },
    async findBySlug(slug) {
      const row = await organizations.findOne({ slug, status: 'approved' });
      return row ? hydrate(row, true) : null;
    }
  };
}
