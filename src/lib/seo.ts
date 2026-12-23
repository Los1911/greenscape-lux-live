// Route-level meta helper. Prerendered snapshots carry the same values for crawlers.
export const routeMeta: Record<string, { title: string; description: string; canonical: string }> = {
  '/': { title: 'GreenScape Lux | Charlotte Lawn Care, Photo Quotes and Proof Photos', description: 'Send photos, get a clear price before work begins, prepay securely, and receive before and after proof photos.', canonical: 'https://greenscapelux.com/' },
  '/partners': { title: 'Realtor and Property Manager Landscaping in Charlotte | GreenScape Lux', description: 'Vacant property trash-out, listing prep, and curb appeal reset with photo proof.', canonical: 'https://greenscapelux.com/partners' },
  '/get-quote': { title: 'Charlotte Lawn Care Photo Quote | GreenScape Lux', description: 'Send photos and ZIP for a clear price before work begins.', canonical: 'https://greenscapelux.com/get-quote' },
  '/professionals': { title: 'Landscapers: Join GreenScape Lux in Charlotte', description: 'Independent Charlotte pros: confirm areas and capacity, accept vendor terms, earn with proof photos.', canonical: 'https://greenscapelux.com/professionals' },
};
export function applyRouteMeta(path: string) {
  const meta = routeMeta[path]; if (!meta) return;
  document.title = meta.title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', meta.description);
  document.querySelector('link[rel="canonical"]')?.setAttribute('href', meta.canonical);
}
