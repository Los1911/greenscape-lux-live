// Prerender public route snapshots after vite build: route meta + citable answer
// content for crawlers/AI search that do not execute the SPA. Safe no-op without dist.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const dist = join(process.cwd(), 'dist');
if (!existsSync(join(dist, 'index.html'))) { console.log('[prerender] no dist, skipping'); process.exit(0); }
const shell = readFileSync(join(dist, 'index.html'), 'utf8');
const pages = {
  'get-quote': ['Charlotte Lawn Care Photo Quote | GreenScape Lux','Send photos and your ZIP, get a clear price before work begins, prepay securely, and receive before and after proof photos.','How much does lawn care cost in Charlotte? Price depends on yard size, condition, and service. GreenScape Lux quotes from photos first, so the clear price arrives before work begins and before prepay.'],
  'partners': ['Realtor and Property Manager Landscaping in Charlotte | GreenScape Lux','Vacant property trash-out, cleanout, listing prep, mulch, and curb appeal reset for Charlotte realtors and property managers, with photo proof.','Charlotte trash-out for realtors and property managers: send property photos and ZIP, coverage is confirmed before quoting, approve the clear scope and price, prepay, and receive before and after proof photos.'],
  'professionals': ['Landscapers: Join GreenScape Lux in Charlotte','Independent Charlotte landscapers: apply as a pro, confirm service areas and weekly capacity, accept vendor terms, and complete jobs with proof photos.','Are operators employees or independent pros? GreenScape Lux operators are independent pros. Dispatch requires agreement acceptance, payout setup, insurance and license checks for the trade, confirmed areas, and capacity.'],
  'greenscape-weekly': ['Greenscape Weekly | GreenScape Lux','A free weekly briefing for Charlotte landscaping operators.','What is Greenscape Weekly? A free operator briefing from GreenScape Lux covering routes, pricing, and seasonal work in Charlotte.'],
  'waitlist': ['Join the Waitlist for Your City | GreenScape Lux','GreenScape Lux launches city by city. Charlotte is live first. Homeowners and operators outside Charlotte can join the waitlist for their city.','Is GreenScape Lux available in my city? Charlotte, NC is the live launch city. Joining the waitlist is not a booking and promises no service date. We open new cities where the waitlist is strongest.'],
  'about': ['About GreenScape Lux | Charlotte Landscaping Marketplace','GreenScape Lux is a Charlotte landscaping marketplace built on photo quotes, clear pricing, prepay, and proof photos.','What ZIPs do you serve? GreenScape Lux serves Charlotte, NC. Send the property ZIP and coverage is confirmed before quoting. Do clients prepay? Yes, clients approve the clear price and prepay securely before work is scheduled.'],
};
for (const [route,[title,desc,answer]] of Object.entries(pages)) {
  let html = shell
    .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
    .replace(/<meta name="description" content="[^"]*"/, `<meta name="description" content="${desc}"`)
    .replace(/<link rel="canonical" href="[^"]*"/, `<link rel="canonical" href="https://greenscapelux.com/${route}"`)
    .replace('<div id="root"></div>', `<div id="root"><main><h1>${title}</h1><p>${desc}</p><p>${answer}</p><p>Call or text 980-746-3836, Mon-Sat 8am-8pm ET.</p></main></div>`);
  mkdirSync(join(dist, route), { recursive: true });
  writeFileSync(join(dist, route, 'index.html'), html);
  console.log('[prerender]', route);
}
