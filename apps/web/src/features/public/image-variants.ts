const canonicalPath = '/assets/canonical/public/';
const optimizedPath = '/assets/canonical/optimized/';

const optimizedImages: Readonly<Record<string, string>> = {
  'about-platform-hero': '1440-3822c2468a',
  'category-duplex': '480-f740aac21d',
  'category-full-commercial-building': '480-b772c23994',
  'category-restaurants-cafes': '480-469e33540a',
  'category-roof': '480-25d0deea07',
  'category-room': '480-f61ccb60fa',
  'category-showrooms': '480-3d9cceb69b',
  'category-villa': '480-31852db377',
  'team-asset-1': '720-782d2c483c',
  'team-asset-2': '720-ab79448030',
  'team-asset-3': '720-233eecb714',
  'team-asset-4': '720-560e2b6a1e',
  'team-asset-5': '720-74e1f92ebd',
  'team-asset-6': '720-a74f5f59ac'
};

export function canonicalImageSources(url: string | undefined, sizes?: string) {
  if (!url?.startsWith(canonicalPath) || !url.endsWith('.png')) return {};
  const name = url.slice(canonicalPath.length, -4);
  if (name === 'home-hero-sadat-city') return {
    srcSet: `${optimizedPath}${name}-960-0d8e944eec.webp 960w, ${optimizedPath}${name}-1080-220e75f2d5.webp 1080w`,
    sizes: sizes ?? '100vw'
  };
  // Category illustrations also appear as large project covers. Use the smaller copy in responsive cards.
  if (name.startsWith('category-') && !sizes) return {};
  const variant = Object.hasOwn(optimizedImages, name) ? optimizedImages[name] : undefined;
  return variant ? { srcSet: `${optimizedPath}${name}-${variant}.webp 1x` } : {};
}
