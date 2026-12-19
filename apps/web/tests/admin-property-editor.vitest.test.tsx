import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { propertyDataSchema } from '@sadat-real-estate/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { AdminPropertyEditor } from '../src/features/admin_properties/editor.tsx';
import { AdminPropertyCover, AdminPropertyPhoto } from '../src/features/admin_properties/photo.tsx';
import { renderWithLocale } from '../src/features/testing/index.ts';
import { useState } from 'react';

const property = propertyDataSchema.parse({ id: 'a'.repeat(24), kind: 'property', name: { en: 'Published villa', ar: 'فيلا منشورة' }, slug: 'published-villa', transactionType: 'sale', source: { providerId: 'b'.repeat(24), sourceType: 'individual_broker' }, status: 'published', active: true, version: 3, createdAt: '2026-10-08T10:00:00Z', updatedAt: '2026-10-08T10:00:00Z', availableActions: ['update'] });
const authorization = { getAuthorizationHeader: () => 'Bearer admin.editor.test' };
const response = (data: unknown) => new Response(JSON.stringify({ data, meta: { requestId: 'editor-test' } }), { headers: { 'content-type': 'application/json' } });
const plan = { name: { ar: 'خطة سنوية', en: 'Annual plan' }, installments: 12, frequency: 'monthly' as const, downPayment: { amount: 100000, currency: 'EGP' }, installmentAmount: { amount: 75000, currency: 'EGP' } };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each(['ar', 'en'] as const)('changes a published property category and type atomically from the admin editor in %s', async locale => {
  const residential = '1'.repeat(24), commercial = '2'.repeat(24), apartment = '3'.repeat(24), shop = '4'.repeat(24);
  const initial = { ...property, propertyTypeId: apartment };
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    if (String(input).includes('/public/properties')) return response({ items: [], categories: [
      { id: residential, slug: 'residential', name: { ar: 'سكني', en: 'Residential' }, propertyCount: 0, order: 0 },
      { id: commercial, slug: 'commercial', name: { ar: 'تجاري', en: 'Commercial' }, propertyCount: 0, order: 1 }
    ], propertyTypes: [
      { id: apartment, categoryId: residential, slug: 'apartment', name: { ar: 'شقة', en: 'Apartment' }, propertyCount: 0, order: 0 },
      { id: shop, categoryId: commercial, slug: 'shop', name: { ar: 'محل', en: 'Shop' }, propertyCount: 0, order: 1 }
    ], page: 1, limit: 1, total: 0 });
    if (init?.method !== 'PATCH') return response({ items: [] });
    const body = JSON.parse(String(init.body)); bodies.push(body);
    return response({ ...initial, ...body, reason: undefined, version: 4 });
  }));
  renderWithLocale(<AdminPropertyEditor initialProperty={initial} locale={locale} authorization={authorization} onSaved={() => undefined} />, { locale });
  const category = screen.getByLabelText(locale === 'ar' ? 'تصنيف العقار' : 'Property category');
  await waitFor(() => expect(category).toHaveValue(residential));
  fireEvent.change(category, { target: { value: commercial } });
  fireEvent.click(screen.getByRole('button', { name: locale === 'ar' ? 'حفظ التعديلات' : 'Save changes' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(locale === 'ar' ? 'اختر نوع العقار' : 'Choose a property type');
  expect(bodies).toHaveLength(0);
  const type = screen.getByLabelText(locale === 'ar' ? 'نوع العقار' : 'Property type');
  expect(within(type).queryByRole('option', { name: locale === 'ar' ? 'شقة' : 'Apartment' })).toBeNull();
  fireEvent.change(type, { target: { value: shop } });
  fireEvent.click(screen.getByRole('button', { name: locale === 'ar' ? 'حفظ التعديلات' : 'Save changes' }));
  await waitFor(() => expect(bodies).toEqual([{ version: 3, reason: 'Administrative property edit', propertyTypeId: shop }]));
});

it('recovers a real version conflict without losing local edits or overwriting untouched server fields', async () => {
  const latest = { ...property, name: { en: 'Published villa', ar: 'عنوان أحدث من السيرفر' }, price: { amount: 2500000, currency: 'EGP' }, version: 4 };
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    if (String(input).endsWith('/media')) return response({ items: [] });
    if (init?.method !== 'PATCH') return response(latest);
    const body = JSON.parse(String(init.body)); bodies.push(body);
    return bodies.length === 1
      ? new Response(JSON.stringify({ error: { code: 'PROPERTY_VERSION_CONFLICT', messageKey: 'errors.conflict', details: [], requestId: 'conflict' } }), { status: 409 })
      : response({ ...latest, name: body.name, version: 5 });
  }));
  function Editor() { const [current, setCurrent] = useState(property); return <AdminPropertyEditor initialProperty={current} locale="en" authorization={authorization} onSaved={setCurrent} />; }
  renderWithLocale(<Editor />, { locale: 'en' });
  fireEvent.change(screen.getByLabelText('Property title EN'), { target: { value: 'Local title change' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  const reload = await screen.findByRole('button', { name: 'Load latest and keep my edits' });
  expect(bodies).toHaveLength(1);
  fireEvent.click(reload);
  await waitFor(() => expect(screen.getByLabelText('Price')).toHaveValue(2500000));
  expect(screen.getByLabelText('Property title EN')).toHaveValue('Local title change');
  expect(screen.getByLabelText('Property title AR')).toHaveValue(latest.name.ar);
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(bodies).toHaveLength(2));
  expect(bodies[1]).toEqual({ version: 4, reason: 'Administrative property edit', name: { en: 'Local title change', ar: latest.name.ar } });
});

it('renews the session for a save exactly once after authorization expires', async () => {
  let token = 'Bearer expired';
  const refresh = vi.fn(async () => { token = 'Bearer renewed'; });
  const writes: string[] = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (_input, init) => {
    if (init?.method !== 'PATCH') return response({ items: [] });
    writes.push(new Headers(init.headers).get('authorization')!);
    return writes.length === 1 ? new Response('', { status: 401 }) : response({ ...property, name: { en: 'Updated title' }, version: 4 });
  }));
  renderWithLocale(<AdminPropertyEditor initialProperty={property} locale="en" authorization={{ getAuthorizationHeader: () => token, refresh }} onSaved={() => undefined} />, { locale: 'en' });
  fireEvent.change(screen.getByLabelText('Property title EN'), { target: { value: 'Updated title' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Changes saved'));
  expect(writes).toEqual(['Bearer expired', 'Bearer renewed']);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('explicitly removes old installment data even when its incompatible fields are absent from the loaded projection', async () => {
  const writes: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (_input, init) => {
    if (init?.method !== 'PATCH') return response({ items: [] });
    writes.push(JSON.parse(String(init.body)));
    return response({ ...property, version: 4 });
  }));
  renderWithLocale(<AdminPropertyEditor initialProperty={property} locale="en" authorization={authorization} onSaved={() => undefined} />, { locale: 'en' });
  fireEvent.click(screen.getByRole('button', { name: 'Remove installments' }));
  expect(writes).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await screen.findByRole('status');
  expect(writes).toEqual([{ version: 3, reason: 'Administrative property edit', paymentPlans: [] }]);
});

it.each(['ar', 'en'] as const)('removes installments without changing sale or publication in %s', async locale => {
  const initial = { ...property, price: { amount: 1000000, currency: 'EGP' }, paymentPlans: [plan] };
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (_input, init) => {
    if (init?.method !== 'PATCH') return response({ items: [] });
    const body = JSON.parse(String(init.body)); bodies.push(body);
    return response({ ...initial, ...body, reason: undefined, version: 4 });
  }));
  const saved = vi.fn();
  renderWithLocale(<AdminPropertyEditor initialProperty={initial} locale={locale} authorization={authorization} onSaved={saved} />, { locale });
  fireEvent.change(screen.getByLabelText(locale === 'ar' ? 'طريقة السداد' : 'Payment method'), { target: { value: 'cash' } });
  expect(bodies).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: locale === 'ar' ? 'حفظ التعديلات' : 'Save changes' }));
  await waitFor(() => expect(saved).toHaveBeenCalledWith(expect.objectContaining({ paymentPlans: [], transactionType: 'sale', status: 'published', version: 4 })));
  expect(bodies).toEqual([{ version: 3, reason: 'Administrative property edit', paymentPlans: [] }]);
  fireEvent.click(screen.getByRole('button', { name: locale === 'ar' ? 'حفظ التعديلات' : 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(locale === 'ar' ? 'لا توجد تعديلات' : 'No new changes'));
  expect(bodies).toHaveLength(1);
});

it('edits one plan while preserving the other plans and rejects invalid inputs before any write', async () => {
  const second = { ...plan, name: { en: 'Second plan' }, installments: 24 };
  const initial = { ...property, price: { amount: 1000000, currency: 'EGP' }, paymentPlans: [plan, second] };
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (_input, init) => {
    if (init?.method !== 'PATCH') return response({ items: [] });
    const body = JSON.parse(String(init.body)); bodies.push(body);
    return response({ ...initial, ...body, reason: undefined, version: 4 });
  }));
  renderWithLocale(<AdminPropertyEditor initialProperty={initial} locale="en" authorization={authorization} onSaved={() => undefined} />, { locale: 'en' });
  const fields = within(screen.getByRole('group', { name: 'Plan 1' }));
  fireEvent.change(fields.getByLabelText('Installments'), { target: { value: '121' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Check installment plan'));
  expect(bodies).toHaveLength(0);
  fireEvent.change(fields.getByLabelText('Installments'), { target: { value: '36' } });
  fireEvent.change(fields.getByLabelText('Payment frequency'), { target: { value: 'quarterly' } });
  fireEvent.change(fields.getByLabelText('Down payment (optional)'), { target: { value: '' } });
  fireEvent.change(fields.getByLabelText('Installment amount (EGP)'), { target: { value: '25000' } });
  fireEvent.change(fields.getByLabelText('Plan name EN'), { target: { value: 'Revised plan' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await screen.findByRole('status');
  expect(bodies[0]).toMatchObject({ version: 3, price: initial.price, paymentPlans: [{ name: { ar: plan.name.ar, en: 'Revised plan' }, installments: 36, frequency: 'quarterly', installmentAmount: { amount: 25000, currency: 'EGP' } }, second] });
  expect((bodies[0]?.paymentPlans as unknown[])[0]).not.toHaveProperty('downPayment');
});

it('adds installments to cash, retains edits on save failure, retries and removes the final plan', async () => {
  let attempts = 0;
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (_input, init) => {
    if (init?.method !== 'PATCH') return response({ items: [] });
    const body = JSON.parse(String(init.body)); bodies.push(body);
    if (++attempts === 1) return new Response('', { status: 503 });
    return response({ ...property, price: { amount: 1000000, currency: 'EGP' }, ...body, reason: undefined, version: attempts + 2 });
  }));
  renderWithLocale(<AdminPropertyEditor initialProperty={{ ...property, price: { amount: 1000000, currency: 'EGP' } }} locale="en" authorization={authorization} onSaved={() => undefined} />, { locale: 'en' });
  fireEvent.change(screen.getByLabelText('Payment method'), { target: { value: 'installments' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Check installment plan'));
  expect(bodies).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('Installment amount (EGP)'), { target: { value: '80000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('entries are preserved'));
  expect(screen.getByLabelText('Installment amount (EGP)')).toHaveValue(80000);
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await screen.findByRole('status');
  expect(bodies[0]).toEqual(bodies[1]);
  expect(bodies[1]).toMatchObject({ version: 3, paymentPlans: [{ installments: 12, installmentAmount: { amount: 80000, currency: 'EGP' } }] });
  fireEvent.click(screen.getByRole('button', { name: 'Remove plan' }));
  expect(screen.getByLabelText('Payment method')).toHaveValue('cash');
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(bodies).toHaveLength(3));
  expect(bodies[2]).toMatchObject({ version: 4, paymentPlans: [] });
});

it('keeps the loaded preview when the authorization object changes without a token change', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response('image', { headers: { 'content-type': 'image/webp' } }));
  vi.stubGlobal('fetch', fetcher);
  const result = renderWithLocale(<AdminPropertyPhoto propertyId={property.id} mediaId={'c'.repeat(24)} filename="Cover" locale="en" authorization={authorization} />, { locale: 'en' });
  const image = await screen.findByRole('img', { name: 'Cover' });
  const initialUrl = image.getAttribute('src');
  result.rerender(<AdminPropertyPhoto propertyId={property.id} mediaId={'c'.repeat(24)} filename="Cover" locale="en" authorization={{ getAuthorizationHeader: () => 'Bearer admin.editor.test' }} />);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(image).toHaveAttribute('src', initialUrl);
});

it('renews an expired session once and uses the refreshed authorization for the image', async () => {
  let token = 'Bearer expired';
  const refresh = vi.fn(async () => { token = 'Bearer renewed'; });
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('', { status: 401 }))
    .mockImplementation(async () => new Response('image', { headers: { 'content-type': 'image/webp' } }));
  vi.stubGlobal('fetch', fetcher);
  renderWithLocale(<AdminPropertyPhoto propertyId={property.id} mediaId={'c'.repeat(24)} filename="Cover" locale="en" authorization={{ getAuthorizationHeader: () => token, refresh }} />, { locale: 'en' });
  await screen.findByRole('img', { name: 'Cover' });
  expect(refresh).toHaveBeenCalledTimes(1);
  // A credential rotation must not reload every successfully fetched preview.
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(new Headers(fetcher.mock.calls[1]?.[1]?.headers).get('authorization')).toBe('Bearer renewed');
});

it('recovers one transient preview failure and offers a fresh request after an image decode failure', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('', { status: 503 }))
    .mockImplementation(async () => new Response('image', { headers: { 'content-type': 'image/webp' } }));
  vi.stubGlobal('fetch', fetcher);
  renderWithLocale(<AdminPropertyPhoto propertyId={property.id} mediaId={'c'.repeat(24)} filename="Cover" locale="en" authorization={authorization} />, { locale: 'en' });
  fireEvent.error(await screen.findByRole('img', { name: 'Cover' }));
  expect(fetcher).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Retry image: Cover' }));
  await screen.findByRole('img', { name: 'Cover' });
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(fetcher.mock.calls[2]?.[1]?.cache).toBe('reload');
});

it('stops a hanging preview at the deadline and exposes retry instead of endless loading', async () => {
  vi.useFakeTimers();
  try {
    const fetcher = vi.fn<typeof fetch>((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    vi.stubGlobal('fetch', fetcher);
    renderWithLocale(<AdminPropertyPhoto propertyId={property.id} mediaId={'c'.repeat(24)} filename="Cover" locale="en" authorization={authorization} />, { locale: 'en' });
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(screen.getByRole('button', { name: 'Retry image: Cover' })).toBeInTheDocument();
    expect(screen.queryByText('Loading image…')).not.toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});

it('also exposes retry when session renewal stalls instead of keeping the image loading', async () => {
  vi.useFakeTimers();
  try {
    const refresh = vi.fn(() => new Promise<void>(() => undefined));
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => new Response('', { status: 401 })));
    renderWithLocale(<AdminPropertyPhoto propertyId={property.id} mediaId={'c'.repeat(24)} filename="Cover" locale="en" authorization={{ ...authorization, refresh }} />, { locale: 'en' });
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Retry image: Cover' })).toBeInTheDocument();
  } finally { vi.useRealTimers(); }
});

it('previews a non-public cover through authenticated admin media without requesting public bytes', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => new Response('', { status: 403 }));
  vi.stubGlobal('fetch', fetcher);
  renderWithLocale(<AdminPropertyCover property={{ ...property, status: 'pending_review', imageUrl: `/api/v1/public/properties/${property.id}/media/${'c'.repeat(24)}/content` }} locale="en" authorization={authorization} />, { locale: 'en' });
  await screen.findByText('Image preview unavailable');
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, init] = fetcher.mock.calls[0]!;
  expect(String(url)).toBe(`/api/v1/admin/properties/${property.id}/media/${'c'.repeat(24)}/content?width=320`);
  expect(new Headers(init?.headers).get('authorization')).toBe('Bearer admin.editor.test');
  expect(init?.credentials).toBe('include');
});

it('keeps short-reason validation visible and never writes until it is corrected or cleared', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => response({ items: [] }));
  vi.stubGlobal('fetch', fetcher);
  renderWithLocale(<AdminPropertyEditor initialProperty={property} locale="en" authorization={authorization} onSaved={() => undefined} />, { locale: 'en' });
  fireEvent.change(screen.getByLabelText('Edit reason (optional)'), { target: { value: 'abc' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Use 5 characters or leave the reason blank'));
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
});

it('queues media and uses the returned field version for the cover, without uploading successful files again on retry', async () => {
  const photo = { id: 'c'.repeat(24), propertyId: property.id, kind: 'image', originalFilename: 'old.jpg', detectedMime: 'image/jpeg', byteSize: 6, sha256: 'd'.repeat(64), sortOrder: 0, isCover: true, processingState: 'ready', active: true, version: 1, createdAt: property.createdAt, updatedAt: property.updatedAt };
  const second = { ...photo, id: 'e'.repeat(24), originalFilename: 'second.jpg', isCover: false, sortOrder: 1 };
  const files = [new File(['first'], 'first.png', { type: 'image/png' }), new File(['second'], 'second.png', { type: 'image/png' })];
  const uploaded: File[] = [];
  let fail = true;
  let current = property;
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    if (new URL(String(input), 'http://local').pathname.endsWith('/content')) return new Response('', { status: 404 });
    if (init?.method === 'POST') {
      uploaded.push(init.body as File);
      if (init.body === files[1] && fail) { fail = false; return new Response('', { status: 503 }); }
      return response({ ...photo, id: init.body === files[0] ? '1'.repeat(24) : '2'.repeat(24), isCover: false });
    }
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body));
      if (String(input).endsWith('/order')) { expect(body.version).toBe(4); expect(body.items[0].mediaId).toBe(second.id); return response({ items: [second] }); }
      current = { ...current, ...body, version: 4 }; delete (current as unknown as Record<string, unknown>).reason;
      return response(current);
    }
    if (String(input).endsWith(property.id)) return response(current);
    return response({ items: [photo, second] });
  });
  vi.stubGlobal('fetch', fetcher);
  renderWithLocale(<AdminPropertyEditor initialProperty={property} locale="en" authorization={authorization} onSaved={() => undefined} />, { locale: 'en' });
  const input = screen.getByLabelText('Add image (JPG / PNG, up to 10 MB)');
  await waitFor(() => expect(input).toBeEnabled());
  fireEvent.change(screen.getByLabelText('Property title EN'), { target: { value: 'Updated villa' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Use as cover' })[1]!);
  fireEvent.change(input, { target: { files } });
  expect(fetcher.mock.calls.some(([, init]) => ['POST', 'PATCH'].includes(init?.method ?? ''))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Some changes were saved'));
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Changes saved'));
  await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).includes(`/media/${'2'.repeat(24)}/content?width=1600`))).toBe(true));
  expect(uploaded).toEqual([files[0], files[1], files[1]]);
  expect(fetcher.mock.calls.filter(([url, init]) => init?.method === 'PATCH' && String(url).endsWith(property.id))).toHaveLength(1);
});

it('keeps failed title edits and retries the unified administrative save at the same version', async () => {
  let attempts = 0;
  const bodies: Record<string, unknown>[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_input, init) => {
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer admin.editor.test');
    if (!init?.method || init.method === 'GET') return response({ items: [] });
    bodies.push(JSON.parse(String(init.body)));
    if (++attempts === 1) return new Response(JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', messageKey: 'errors.serviceUnavailable', requestId: 'editor-test', details: [] } }), { status: 503, headers: { 'content-type': 'application/json' } });
    return response({ ...property, name: bodies.at(-1)?.name, version: 4 });
  });
  vi.stubGlobal('fetch', fetcher);
  const saved = vi.fn();
  renderWithLocale(<AdminPropertyEditor initialProperty={property} locale="en" authorization={authorization} onSaved={saved} />, { locale: 'en' });
  fireEvent.change(screen.getByLabelText('Edit reason (optional)'), { target: { value: 'Correct property title' } });
  fireEvent.change(screen.getByLabelText('Property title EN'), { target: { value: 'Updated villa' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('entries are preserved'));
  expect(screen.getByLabelText('Property title EN')).toHaveValue('Updated villa');
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(saved).toHaveBeenCalledWith(expect.objectContaining({ status: 'published', version: 4 })));
  expect(bodies).toEqual([expect.objectContaining({ version: 3, name: { ar: 'فيلا منشورة', en: 'Updated villa' } }), expect.objectContaining({ version: 3 })]);
  expect(Object.keys(bodies[0]!).sort()).toEqual(['name', 'reason', 'version']);
});

it('removes a photo through the administrative route with a reason and does not render deleted media', async () => {
  const media = { id: 'c'.repeat(24), propertyId: property.id, kind: 'image', originalFilename: 'photo.jpg', detectedMime: 'image/jpeg', byteSize: 6, sha256: 'd'.repeat(64), sortOrder: 0, isCover: true, processingState: 'ready', active: true, version: 1, createdAt: property.createdAt, updatedAt: property.updatedAt };
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    if (new URL(String(input), 'http://local').pathname.endsWith('/content')) return new Response('', { status: 404 });
    if (String(input).endsWith(property.id)) return response(property);
    if (!init?.method || init.method === 'GET') return response({ items: [media, { ...media, id: 'e'.repeat(24), originalFilename: 'deleted.jpg', active: false, processingState: 'deleted' }] });
    expect(String(input)).toContain(`/admin/properties/${property.id}/media/${media.id}`);
    expect(init.method).toBe('DELETE');
    expect(decodeURIComponent(new Headers(init.headers).get('x-edit-reason')!)).toBe('Remove outdated property photo');
    return response({ ...media, active: false, processingState: 'deleted' });
  });
  vi.stubGlobal('fetch', fetcher);
  renderWithLocale(<AdminPropertyEditor initialProperty={property} locale="en" authorization={authorization} onSaved={() => undefined} />, { locale: 'en' });
  await screen.findByRole('button', { name: /^Remove$/ });
  expect(screen.queryByText('deleted.jpg')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Edit reason (optional)'), { target: { value: 'Remove outdated property photo' } });
  fireEvent.click(screen.getByRole('button', { name: /^Remove$/ }));
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Changes saved'));
  expect(screen.queryByRole('button', { name: /^Remove$/ })).not.toBeInTheDocument();
});

it('validates the whole editor and saves title, description, price and layout in one atomic request', async () => {
  let current = { ...property, price: { amount: 1000, currency: 'EGP' } };
  let fail = true;
  const writes: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    if (init?.method !== 'PATCH') return response({ items: [] });
    expect(String(input)).toBe(`/api/v1/admin/properties/${property.id}`);
    const body = JSON.parse(String(init.body)); writes.push(body);
    expect(body.version).toBe(current.version);
    if (fail) { fail = false; return new Response('', { status: 503 }); }
    const changes = { ...body }; delete changes.version; delete changes.reason;
    current = { ...current, ...changes, version: current.version + 1 };
    return response(current);
  }));
  renderWithLocale(<AdminPropertyEditor initialProperty={current} locale="en" authorization={authorization} onSaved={() => undefined} />, { locale: 'en' });
  expect(screen.getAllByRole('button', { name: 'Save changes' })).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('Property title EN'), { target: { value: 'Updated villa' } });
  fireEvent.change(screen.getByLabelText('Property description EN'), { target: { value: 'New description' } });
  fireEvent.change(screen.getByLabelText('Area in square meters'), { target: { value: '145' } });
  fireEvent.change(screen.getByLabelText('Bedrooms'), { target: { value: '3' } });
  fireEvent.change(screen.getByLabelText('Bathrooms'), { target: { value: '2' } });
  fireEvent.change(screen.getByLabelText('Floor'), { target: { value: '4' } });
  fireEvent.change(screen.getByLabelText('Building floors'), { target: { value: '9' } });
  fireEvent.change(screen.getByLabelText('Price'), { target: { value: '-1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Check price'));
  expect(writes).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('Price'), { target: { value: '2000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('entries are preserved'));
  expect(current.version).toBe(3);
  expect(screen.getByLabelText('Property description EN')).toHaveValue('New description');
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Changes saved'));
  await waitFor(() => expect(screen.getByRole('status')).toHaveFocus());
  expect(writes.map(write => write.version)).toEqual([3, 3]);
  expect(current).toMatchObject({ version: 4, status: 'published', price: { amount: 2000 }, name: { en: 'Updated villa' }, area: { value: 145, unit: 'sqm' }, layout: { bedrooms: 3, bathrooms: 2, floor: 4, totalFloors: 9 } });
});

it('saves without a typed reason and records an automatic administrative edit reason', async () => {
  const fetcher = vi.fn<typeof fetch>(async (_input, init) => init?.method === 'PATCH' ? response({ ...property, name: { en: 'Updated villa' }, version: 4 }) : response({ items: [] }));
  vi.stubGlobal('fetch', fetcher);
  renderWithLocale(<AdminPropertyEditor initialProperty={property} locale="en" authorization={authorization} onSaved={() => undefined} />, { locale: 'en' });
  fireEvent.change(screen.getByLabelText('Property title EN'), { target: { value: 'Updated villa' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Changes saved'));
  const write = fetcher.mock.calls.find(([, init]) => init?.method === 'PATCH')!;
  expect(JSON.parse(String(write[1]?.body))).toMatchObject({ version: 3, reason: 'Administrative property edit', name: { en: 'Updated villa' } });
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it.each([false, true])('uploads a cover without a typed reason when delivery status changes: %s', async changeDeliveryStatus => {
  const media = { id: 'c'.repeat(24), propertyId: property.id, kind: 'image', originalFilename: 'new-cover.png', detectedMime: 'image/png', byteSize: 12, sha256: 'd'.repeat(64), sortOrder: 0, isCover: true, processingState: 'ready', active: true, version: 1, createdAt: property.createdAt, updatedAt: property.updatedAt };
  const imageUrl = `/api/v1/public/properties/${property.id}/media/${media.id}/content`;
  const saved = vi.fn();
  const writes: unknown[] = [];
  let current = property;
  let uploads = 0;
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    if (init?.method === 'PATCH' && String(input).endsWith(property.id)) {
      const body = JSON.parse(String(init.body));
      writes.push(body);
      current = { ...property, deliveryStatus: body.deliveryStatus, version: 4 };
      return response(current);
    }
    if (init?.method === 'POST') {
      uploads++;
      expect(String(input)).toBe(`/api/v1/admin/properties/${property.id}/media`);
      expect(decodeURIComponent(new Headers(init.headers).get('x-edit-reason')!)).toBe('Administrative property edit');
      expect(init.body).toBeInstanceOf(File);
      return response(media);
    }
    if (String(input).endsWith(property.id)) return response({ ...current, imageUrl });
    if (new URL(String(input), 'http://local').pathname.endsWith('/content')) return new Response('', { status: 404 });
    return response({ items: [] });
  }));
  renderWithLocale(<AdminPropertyEditor initialProperty={property} locale="en" authorization={authorization} onSaved={saved} />, { locale: 'en' });
  const input = screen.getByLabelText('Add image (JPG / PNG, up to 10 MB)');
  await waitFor(() => expect(input).toBeEnabled());
  if (changeDeliveryStatus) fireEvent.change(screen.getByLabelText('Delivery status'), { target: { value: 'ready_to_move' } });
  fireEvent.change(input, { target: { files: [new File(['image bytes'], media.originalFilename, { type: 'image/png' })] } });
  expect(uploads).toBe(0);
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(saved).toHaveBeenCalledWith(expect.objectContaining({ imageUrl, status: 'published', active: true })));
  expect(uploads).toBe(1);
  expect(writes).toEqual(changeDeliveryStatus ? [{ version: 3, reason: 'Administrative property edit', deliveryStatus: 'ready_to_move' }] : []);
  expect(screen.getByText('Cover image')).toBeVisible();
});

it('keeps the legacy cover published until its replacement upload succeeds', async () => {
  const initial = { ...property, imageUrl: 'https://images.example.com/old-cover.jpg' };
  const media = { id: 'c'.repeat(24), propertyId: property.id, kind: 'image', originalFilename: 'replacement.png', detectedMime: 'image/png', byteSize: 12, sha256: 'd'.repeat(64), sortOrder: 0, isCover: true, processingState: 'ready', active: true, version: 1, createdAt: property.createdAt, updatedAt: property.updatedAt };
  const imageUrl = `/api/v1/public/properties/${property.id}/media/${media.id}/content`;
  let current = initial;
  const saved = vi.fn();
  const writes: string[] = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input), 'http://local').pathname;
    if (path.endsWith('/media') && init?.method === 'POST') {
      writes.push('upload');
      if (writes.length === 1) return new Response('', { status: 503 });
      current = { ...current, imageUrl, version: 4 };
      return response(media);
    }
    if (path.endsWith(property.id) && init?.method === 'PATCH') {
      writes.push('patch');
      current = { ...current, ...JSON.parse(String(init.body)) };
      return response(current);
    }
    if (path.endsWith(property.id)) return response(current);
    if (path.endsWith('/content')) return new Response('', { status: 404 });
    return response({ items: [] });
  }));

  renderWithLocale(<AdminPropertyEditor initialProperty={initial} locale="en" authorization={authorization} onSaved={saved} />, { locale: 'en' });
  fireEvent.click(await screen.findByRole('button', { name: 'Remove old image' }));
  fireEvent.change(screen.getByLabelText('Add image (JPG / PNG, up to 10 MB)'), { target: { files: [new File(['image bytes'], media.originalFilename, { type: 'image/png' })] } });
  const save = screen.getByRole('button', { name: 'Save changes' });
  fireEvent.click(save);
  await screen.findByRole('alert');
  expect(writes).toEqual(['upload']);
  expect(current.imageUrl).toBe(initial.imageUrl);
  expect(screen.getByRole('button', { name: 'Remove' })).toBeVisible();

  fireEvent.click(save);
  await waitFor(() => expect(saved).toHaveBeenCalledWith(expect.objectContaining({ imageUrl, status: 'published' })));
  expect(writes).toEqual(['upload', 'upload']);
});

it('does not delete a photo when re-uploading the same bytes resolves to that photo', async () => {
  const photo = { id: 'c'.repeat(24), propertyId: property.id, kind: 'image', originalFilename: 'cover.jpg', detectedMime: 'image/jpeg', byteSize: 12, sha256: 'd'.repeat(64), sortOrder: 0, isCover: true, processingState: 'ready', active: true, version: 1, createdAt: property.createdAt, updatedAt: property.updatedAt };
  const imageUrl = `/api/v1/public/properties/${property.id}/media/${photo.id}/content`;
  const current = { ...property, imageUrl };
  const writes: string[] = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input), 'http://local').pathname;
    if (init?.method === 'POST' || init?.method === 'DELETE') {
      writes.push(init.method);
      return response(photo);
    }
    if (path.endsWith('/content')) return new Response('', { status: 404 });
    return response(path.endsWith('/media') ? { items: [photo] } : current);
  }));
  renderWithLocale(<AdminPropertyEditor initialProperty={current} locale="en" authorization={authorization} onSaved={() => undefined} />, { locale: 'en' });
  fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
  fireEvent.change(screen.getByLabelText('Add image (JPG / PNG, up to 10 MB)'), { target: { files: [new File(['image bytes'], photo.originalFilename, { type: 'image/jpeg' })] } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Changes saved'));
  expect(writes).toEqual(['POST']);
  expect(screen.getAllByText('Cover image', { exact: true })).toHaveLength(1);
});
