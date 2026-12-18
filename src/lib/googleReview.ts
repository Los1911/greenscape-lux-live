// Set VITE_GOOGLE_REVIEW_URL to the Google Business Profile review link when copied from GBP.
// Fallback opens a Google search for the Charlotte profile. No fake review link.
export const GOOGLE_REVIEW_URL =
  import.meta.env.VITE_GOOGLE_REVIEW_URL ||
  'https://www.google.com/search?q=GreenScape+Lux+Charlotte+NC+reviews';
