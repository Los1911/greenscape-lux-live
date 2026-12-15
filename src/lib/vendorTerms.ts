export const VENDOR_AGREEMENT_VERSION = '2026-12-15-v1';
export const VENDOR_TERMS_SUMMARY = [
  'Independent contractor: you are not a GreenScape Lux employee and no job volume is guaranteed.',
  'You choose your trades, service areas, capacity, and blackout dates. Accept only work you can complete safely and on schedule.',
  'Clients prepay GreenScape Lux. Payout is through Stripe Connect after proof photos and completion approval, subject to dispute, damage, rework, or documentation holds.',
  'Price locks when the client pays. No side deals and no taking GreenScape Lux clients off platform.',
  'Keep insurance and licenses current for your trades. Expired or unverified documents pause assignments. Do not perform regulated work without required credentials.',
  'Before and after proof photos are required. Communicate through the platform and report hazards or scope changes before extra work.',
  'You are responsible for your taxes, crew, equipment, safety, workers compensation where required, and lawful disposal. Trash-out work requires lawful disposal and dump receipts when requested.',
  'GreenScape Lux may pause or remove a vendor for quality, communication, fraud, safety, or repeated standard failures.',
] as const;
export function hasCurrentVendorTerms(rows?: Array<{agreement_version?: string|null}>|null){return !!rows?.some(r=>r.agreement_version===VENDOR_AGREEMENT_VERSION)}
