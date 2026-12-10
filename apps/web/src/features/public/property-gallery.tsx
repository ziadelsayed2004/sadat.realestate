import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { PublicPropertyDetails, PublicPropertyMedia, SupportedLocale } from '@sadat-real-estate/contracts';
import { Modal } from '../design_system/index.ts';
import { UxStateView } from '../ux_states/index.ts';
import { PublicMediaImage, safePublicUrl } from './components.tsx';
import type { PublicPropertyDetailsCopy } from './details-copy.ts';

const pageImageSizes = '(max-width: 620px) calc(100vw - 1rem), (max-width: 900px) 92vw, (max-width: 1300px) 64vw, 811px';
const viewerImageSizes = '(max-width: 40rem) 92vw, 1100px';

function GalleryVideo({ url, copy }: { readonly url: string | undefined; readonly copy: PublicPropertyDetailsCopy }) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) return <UxStateView state="error" title={copy.videoUnavailable} />;
  return <video src={url} controls playsInline preload="metadata" aria-label={copy.galleryTitle} onError={() => setFailed(true)} />;
}

function GalleryStrip({ media, selected, copy, onSelect }: {
  readonly media: readonly PublicPropertyMedia[];
  readonly selected: PublicPropertyMedia | undefined;
  readonly copy: PublicPropertyDetailsCopy;
  readonly onSelect: (item: PublicPropertyMedia) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const track = strip.current;
    const active = track?.querySelector('[aria-pressed="true"]');
    if (!track || !active) return;
    const frame = track.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    // Scroll only the filmstrip, even when the viewer is below the fold.
    if (item.left < frame.left) track.scrollBy({ left: item.left - frame.left });
    else if (item.right > frame.right) track.scrollBy({ left: item.right - frame.right });
  }, [selected?.id]);

  if (media.length < 2) return null;
  return (
    <div className="public-property-details__gallery-thumbnails" ref={strip} role="group" aria-label={copy.galleryTitle}>
      {media.map((item, index) => (
        <button key={item.id} type="button" aria-label={copy.mediaItem(index + 1)} aria-pressed={item.id === selected?.id} onClick={() => onSelect(item)}>
          {item.kind === 'image' ? (
            <PublicMediaImage src={item.imageUrl} alt="" previewWidth={160} fallback={<span aria-hidden="true">{index + 1}</span>} />
          ) : item.kind === 'video' ? (
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6.5 18 12l-9 5.5z" fill="currentColor" /></svg>
          ) : <span aria-hidden="true">PDF</span>}
        </button>
      ))}
    </div>
  );
}

function GalleryFrame({ media, selected, copy, locale, onSelect, onOpen, priority = false, expanded = false }: {
  readonly media: readonly PublicPropertyMedia[];
  readonly selected: PublicPropertyMedia | undefined;
  readonly locale: SupportedLocale;
  readonly copy: PublicPropertyDetailsCopy;
  readonly onSelect: (item: PublicPropertyMedia) => void;
  readonly onOpen?: ((item: PublicPropertyMedia) => void) | undefined;
  readonly priority?: boolean | undefined;
  readonly expanded?: boolean;
}) {
  const touch = useRef<{ x: number; y: number } | undefined>(undefined);
  const suppressClick = useRef(false);
  const index = Math.max(0, media.findIndex(item => item.id === selected?.id));
  const url = safePublicUrl(selected?.imageUrl);
  const ar = locale === 'ar';
  const previous = media[index - 1];
  const next = media[index + 1];
  const release = (event: PointerEvent<HTMLDivElement>) => {
    const start = touch.current;
    touch.current = undefined;
    if (!start || event.pointerType !== 'touch') return;
    const distance = event.clientX - start.x;
    if (Math.abs(distance) < 44 || Math.abs(distance) <= Math.abs(event.clientY - start.y) * 1.3) return;
    const item = (distance > 0) === ar ? next : previous;
    if (item) onSelect(item);
    suppressClick.current = true;
  };

  return (
    <>
      <div
        className="public-property-details__gallery-main"
        data-media-kind={selected?.kind}
        data-gallery-expanded={expanded || undefined}
        onPointerDown={event => {
          suppressClick.current = false;
          touch.current = undefined;
          if (selected?.kind === 'image' && event.isPrimary && event.pointerType === 'touch' && !(event.target instanceof Element && event.target.closest('button[aria-disabled]'))) touch.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerUp={release}
        onPointerCancel={() => { touch.current = undefined; }}
      >
        {selected?.kind === 'floor_plan' ? (
          <div className="public-property-details__floor-plan">
            <strong>{ar ? 'مخطط العقار' : 'Property floor plan'}</strong>
            <p>{selected.originalFilename}</p>
            {url ? <a href={url} target="_blank" rel="noopener noreferrer">{ar ? 'فتح أو تنزيل المخطط (PDF)' : 'Open or download floor plan (PDF)'}</a> : null}
          </div>
        ) : selected?.kind === 'video' ? <GalleryVideo key={selected.id} url={url} copy={copy} /> : (
          <PublicMediaImage
            src={selected?.imageUrl}
            alt={copy.mediaItem(index + 1)}
            fallback={<UxStateView state="missing_image" title={copy.imageUnavailable} />}
            loading="eager"
            priority={priority}
            previewWidth={expanded ? 1600 : 960}
            sizes={expanded ? viewerImageSizes : pageImageSizes}
            showLoading
          />
        )}
        {onOpen && selected?.kind === 'image' && url ? (
          <button className="public-property-details__gallery-open" type="button" aria-label={copy.openImage} onClick={event => {
            if (event.detail === 0 || !suppressClick.current) onOpen(selected);
          }}>
            <span className="public-property-details__gallery-control" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M9 5H5v4m10-4h4v4M5 15v4h4m10-4v4h-4" /></svg>
            </span>
          </button>
        ) : null}
        {media.length > 1 ? (
          <>
            <button type="button" className="public-property-details__gallery-control public-property-details__gallery-control--previous" aria-label={copy.previousMedia} aria-disabled={!previous} onClick={() => { if (previous) onSelect(previous); }}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ar ? 'm9 6 6 6-6 6' : 'm15 6-6 6 6 6'} /></svg>
            </button>
            <button type="button" className="public-property-details__gallery-control public-property-details__gallery-control--next" aria-label={copy.nextMedia} aria-disabled={!next} onClick={() => { if (next) onSelect(next); }}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ar ? 'm15 6-6 6 6 6' : 'm9 6 6 6-6 6'} /></svg>
            </button>
            <span className="public-property-details__gallery-position" aria-live="polite" aria-atomic="true">
              <bdi dir="ltr" aria-hidden="true">{index + 1} / {media.length}</bdi>
              <span className="public-property-details__visually-hidden">{copy.mediaPosition(index + 1, media.length)}</span>
            </span>
          </>
        ) : null}
      </div>
      <GalleryStrip media={media} selected={selected} copy={copy} onSelect={onSelect} />
    </>
  );
}

export function PropertyGallery({ locale, media, copy, transactionType, installmentAvailable }: {
  readonly locale: SupportedLocale;
  readonly media: readonly PublicPropertyMedia[];
  readonly copy: PublicPropertyDetailsCopy;
  readonly transactionType: PublicPropertyDetails['transactionType'];
  readonly installmentAvailable?: boolean | undefined;
}) {
  const cover = media.find(item => item.kind === 'image' && item.isCover) ?? media.find(item => item.kind === 'image') ?? media[0];
  const [selectedId, setSelectedId] = useState<string>();
  const [viewerId, setViewerId] = useState<string>();
  const selected = media.find(item => item.id === selectedId) ?? cover;
  const images = viewerId ? media.filter(item => item.kind === 'image') : [];
  const viewerImage = images.find(item => item.id === viewerId);
  const select = (item: PublicPropertyMedia) => setSelectedId(item.id);
  const selectViewer = (item: PublicPropertyMedia) => setViewerId(item.id);
  const closeViewer = () => { if (viewerImage) select(viewerImage); setViewerId(undefined); };
  const navigateWithKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || (event.target instanceof HTMLElement && event.target.closest('video'))) return;
    const items = viewerImage ? images : media;
    const index = items.findIndex(item => item.id === (viewerImage ?? selected)?.id);
    const step = locale === 'ar' ? -1 : 1;
    let target: number;
    switch (event.key) {
      case 'ArrowRight': target = index + step; break;
      case 'ArrowLeft': target = index - step; break;
      case 'Home': target = 0; break;
      case 'End': target = items.length - 1; break;
      default: return;
    }
    if (items.length < 2) return;
    event.preventDefault();
    const item = items[target];
    if (item) (viewerImage ? selectViewer : select)(item);
  };

  return (
    <section className="public-property-details__gallery" aria-labelledby="public-property-details-gallery-title" data-gallery="true" onKeyDown={navigateWithKeys}>
      <h2 id="public-property-details-gallery-title" className="public-property-details__visually-hidden">{copy.galleryTitle}</h2>
      <div className="public-property-details__gallery-badges">
        {installmentAvailable ? <span className="public-property-details__gallery-badge public-property-details__gallery-badge--installment">{copy.installments}</span> : null}
        <span className="public-property-details__gallery-badge public-property-details__gallery-badge--transaction">{transactionType === 'sale' ? copy.sale : copy.rent}</span>
      </div>
      <GalleryFrame media={media} selected={selected} locale={locale} copy={copy} onSelect={select} onOpen={selectViewer} priority={selected?.id === cover?.id} />
      {media.length === 0 ? <p className="public-property-details__media-note">{copy.mediaUnavailable}</p> : null}
      <Modal open={Boolean(viewerImage)} className="public-property-details__gallery-dialog" title={copy.galleryTitle} closeLabel={copy.close} onClose={closeViewer}>
        <GalleryFrame media={images} selected={viewerImage} locale={locale} copy={copy} onSelect={selectViewer} expanded />
      </Modal>
    </section>
  );
}
