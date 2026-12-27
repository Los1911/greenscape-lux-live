// Global email template styling and logo
const GREENSCAPE_LOGO = "https://d64gsuwffb70l.cloudfront.net/68875f8ee1bf860dd7a01934_1756530955972_72d9826f.webp";

const globalEmailStyles = {
  backgroundColor: "#000000",
  textColor: "#10b981",
  secondaryTextColor: "#64748b",
  containerBg: "#111111",
  borderColor: "#10b981"
};

function createEmailHeader(): string {
  return `
    <div style="text-align: center; margin-bottom: 40px; padding: 20px; background: ${globalEmailStyles.containerBg}; border-radius: 12px; border: 1px solid ${globalEmailStyles.borderColor};">
      <h1 style="color: ${globalEmailStyles.textColor}; font-size: 32px; margin: 0; text-shadow: 0 0 10px ${globalEmailStyles.textColor};">GreenScape Lux</h1>
      <p style="color: ${globalEmailStyles.secondaryTextColor}; margin: 10px 0 0 0; font-size: 14px;">Premium Landscaping Services</p>
    </div>
  `;
}

function createEmailFooter(): string {
  return `
    <div style="text-align: center; margin-top: 40px; padding: 20px; background: ${globalEmailStyles.containerBg}; border-radius: 8px; border-top: 1px solid ${globalEmailStyles.borderColor};">
      <p style="color: ${globalEmailStyles.secondaryTextColor}; font-size: 12px; margin: 0;">© GreenScape Lux • Charlotte NC</p>
      <p style="color: ${globalEmailStyles.secondaryTextColor}; font-size: 12px; margin: 5px 0 0 0;">This message was sent automatically by GreenScape Lux</p>
    </div>
  `;
}

export function passwordResetTemplate({ resetLink }: { resetLink: string }): string {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Reset Your Password - GreenScape Lux</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: ${globalEmailStyles.backgroundColor}; color: ${globalEmailStyles.textColor}; font-family: Arial, sans-serif;">
      <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
        ${createEmailHeader()}
        <div style="background: ${globalEmailStyles.containerBg}; padding: 40px; border-radius: 12px; border: 1px solid ${globalEmailStyles.borderColor};">
          <h2 style="color: ${globalEmailStyles.textColor}; font-size: 28px; margin: 0 0 20px 0; text-align: center;">Reset your GreenScape Lux password</h2>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 30px; text-align: center;">Click the button below to set a new password for your account.</p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${resetLink}" style="display: inline-block; background: ${globalEmailStyles.textColor}; color: #000000; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px;">Set new password</a>
          </div>
          <hr style="border: none; border-top: 1px solid ${globalEmailStyles.borderColor}; margin: 30px 0;" />
          <p style="font-size: 14px; color: ${globalEmailStyles.secondaryTextColor}; text-align: center;">If you did not request this, you can safely ignore this message.</p>
          <p style="font-size: 14px; color: ${globalEmailStyles.secondaryTextColor}; text-align: center; margin-top: 20px;"><strong>Having trouble with the button?</strong><br/>Copy and paste this link into your browser:</p>
          <p style="font-size: 12px; color: ${globalEmailStyles.textColor}; word-break: break-all; text-align: center; background: #222222; padding: 10px; border-radius: 4px; margin: 10px 0;">${resetLink}</p>
        </div>
        ${createEmailFooter()}
      </div>
    </body>
    </html>
  `;
}

export function profileConfirmationTemplate({ name }: { name: string }): string {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Profile Updated - GreenScape Lux</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: ${globalEmailStyles.backgroundColor}; color: ${globalEmailStyles.textColor}; font-family: Arial, sans-serif;">
      <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
        ${createEmailHeader()}
        <div style="background: ${globalEmailStyles.containerBg}; padding: 40px; border-radius: 12px; border: 1px solid ${globalEmailStyles.borderColor};">
          <h2 style="color: ${globalEmailStyles.textColor}; font-size: 28px; margin: 0 0 20px 0; text-align: center;">Profile Updated Successfully</h2>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Dear ${name},</p>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Your GreenScape Lux profile has been updated successfully. All changes have been saved to your account.</p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="https://greenscapelux.com/client-dashboard" style="display: inline-block; background: ${globalEmailStyles.textColor}; color: #000000; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px;">View Dashboard</a>
          </div>
        </div>
        ${createEmailFooter()}
      </div>
    </body>
    </html>
  `;
}

export function jobAssignmentTemplate({ name, landscaperName, jobTitle, scheduledDate }: { 
  name: string; 
  landscaperName: string; 
  jobTitle: string; 
  scheduledDate: string; 
}): string {
  const formattedDate = new Date(scheduledDate).toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Landscaper Assigned - GreenScape Lux</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: ${globalEmailStyles.backgroundColor}; color: ${globalEmailStyles.textColor}; font-family: Arial, sans-serif;">
      <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
        ${createEmailHeader()}
        <div style="background: ${globalEmailStyles.containerBg}; padding: 40px; border-radius: 12px; border: 1px solid ${globalEmailStyles.borderColor};">
          <h2 style="color: ${globalEmailStyles.textColor}; font-size: 28px; margin: 0 0 20px 0; text-align: center;">Landscaper Assigned to Your Job</h2>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Dear ${name},</p>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Great news! We've assigned a professional landscaper to your job.</p>
          <div style="background: #222222; padding: 20px; border-radius: 8px; margin: 20px 0; border: 1px solid ${globalEmailStyles.borderColor};">
            <p style="margin: 0 0 10px 0; color: ${globalEmailStyles.textColor}; font-weight: bold;">Job Details:</p>
            <p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Service: ${jobTitle}</p>
            <p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Landscaper: ${landscaperName}</p>
            <p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Scheduled: ${formattedDate}</p>
          </div>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Your landscaper will contact you soon to confirm the appointment details.</p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="https://greenscapelux.com/client-dashboard" style="display: inline-block; background: ${globalEmailStyles.textColor}; color: #000000; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px;">View Job Details</a>
          </div>
        </div>
        ${createEmailFooter()}
      </div>
    </body>
    </html>
  `;
}

export function quoteRequestTemplate({ name, email, phone, services, propertySize, budget, message, address }: { 
  name: string; 
  email: string; 
  phone?: string; 
  services: string[]; 
  propertySize?: string; 
  budget?: string; 
  message?: string;
  address?: string;
}): string {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>New Quote Request - GreenScape Lux</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: ${globalEmailStyles.backgroundColor}; color: ${globalEmailStyles.textColor}; font-family: Arial, sans-serif;">
      <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
        ${createEmailHeader()}
        <div style="background: ${globalEmailStyles.containerBg}; padding: 40px; border-radius: 12px; border: 1px solid ${globalEmailStyles.borderColor};">
          <h2 style="color: ${globalEmailStyles.textColor}; font-size: 28px; margin: 0 0 20px 0; text-align: center;">New Quote Request</h2>
          <div style="background: #222222; padding: 20px; border-radius: 8px; margin: 20px 0; border: 1px solid ${globalEmailStyles.borderColor};">
            <p style="margin: 0 0 10px 0; color: ${globalEmailStyles.textColor}; font-weight: bold;">Contact Information:</p>
            <p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Name: ${name}</p>
            <p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Email: ${email}</p>
            ${phone ? `<p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Phone: ${phone}</p>` : ''}
            ${address ? `<p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Property Address: ${address}</p>` : ''}
          </div>
          <div style="background: #222222; padding: 20px; border-radius: 8px; margin: 20px 0; border: 1px solid ${globalEmailStyles.borderColor};">
            <p style="margin: 0 0 10px 0; color: ${globalEmailStyles.textColor}; font-weight: bold;">Services Requested:</p>
            <ul style="margin: 10px 0; padding-left: 20px; color: ${globalEmailStyles.secondaryTextColor};">
              ${services.map(service => `<li style="margin: 5px 0;">${service}</li>`).join('')}
            </ul>
            ${propertySize ? `<p style="margin: 10px 0 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Property Size: ${propertySize}</p>` : ''}
            ${budget ? `<p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Budget: ${budget}</p>` : ''}
          </div>
          ${message ? `
            <div style="background: #222222; padding: 20px; border-radius: 8px; margin: 20px 0; border: 1px solid ${globalEmailStyles.borderColor};">
              <p style="margin: 0 0 10px 0; color: ${globalEmailStyles.textColor}; font-weight: bold;">Additional Message:</p>
              <p style="margin: 0; color: ${globalEmailStyles.secondaryTextColor}; line-height: 1.6;">${message}</p>
            </div>
          ` : ''}
        </div>
        ${createEmailFooter()}
      </div>
    </body>
    </html>
  `;
}


export function contactFormTemplate({ name, email, phone, subject, message }: { 
  name: string; 
  email: string; 
  phone?: string; 
  subject?: string; 
  message: string; 
}): string {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>New Contact Form Submission - GreenScape Lux</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: ${globalEmailStyles.backgroundColor}; color: ${globalEmailStyles.textColor}; font-family: Arial, sans-serif;">
      <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
        ${createEmailHeader()}
        <div style="background: ${globalEmailStyles.containerBg}; padding: 40px; border-radius: 12px; border: 1px solid ${globalEmailStyles.borderColor};">
          <h2 style="color: ${globalEmailStyles.textColor}; font-size: 28px; margin: 0 0 20px 0; text-align: center;">New Contact Form Submission</h2>
          <div style="background: #222222; padding: 20px; border-radius: 8px; margin: 20px 0; border: 1px solid ${globalEmailStyles.borderColor};">
            <p style="margin: 0 0 10px 0; color: ${globalEmailStyles.textColor}; font-weight: bold;">Contact Information:</p>
            <p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Name: ${name}</p>
            <p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Email: ${email}</p>
            ${phone ? `<p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Phone: ${phone}</p>` : ''}
            ${subject ? `<p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Subject: ${subject}</p>` : ''}
          </div>
          <div style="background: #222222; padding: 20px; border-radius: 8px; margin: 20px 0; border: 1px solid ${globalEmailStyles.borderColor};">
            <p style="margin: 0 0 10px 0; color: ${globalEmailStyles.textColor}; font-weight: bold;">Message:</p>
            <p style="margin: 0; color: ${globalEmailStyles.secondaryTextColor}; line-height: 1.6;">${message}</p>
          </div>
        </div>
        ${createEmailFooter()}
      </div>
    </body>
    </html>
  `;
}

/**
 * Trade-catered welcome copy (Dec 25, 2026). Keys are the canonical trade ids
 * stored in landscapers.specialties (see src/lib/vendorTrades.ts). The first
 * specialty is the operator's primary trade and drives the jobs line; the
 * documentation note reflects that trade's insurance/credential gates from
 * the vendor trade catalog. No coverage claims about GreenScape Lux itself,
 * and no job-volume promises.
 */
const LANDSCAPER_TRADE_WELCOME: Record<string, { label: string; jobs: string; insurance: boolean; credential: boolean }> = {
  landscaping: { label: 'Landscaping & Lawn Care', jobs: 'mowing, edging, trimming, and recurring lawn maintenance routes', insurance: false, credential: false },
  mulch_pine_straw: { label: 'Mulch & Pine Straw', jobs: 'mulch, pine straw, and rock installation jobs', insurance: false, credential: false },
  hedge_shrub: { label: 'Hedge & Shrub Trimming', jobs: 'hedge shaping and shrub trimming jobs', insurance: false, credential: false },
  leaf_cleanup: { label: 'Leaf & Seasonal Cleanup', jobs: 'leaf removal and seasonal cleanup jobs', insurance: false, credential: false },
  sod: { label: 'Sod Installation', jobs: 'sod installation jobs', insurance: true, credential: false },
  aeration_overseed: { label: 'Aeration & Overseeding', jobs: 'aeration and overseeding jobs', insurance: false, credential: false },
  irrigation: { label: 'Irrigation', jobs: 'irrigation installation and repair jobs through our partner lane', insurance: true, credential: true },
  tree_partner: { label: 'Tree Work', jobs: 'tree trimming, removal, and stump grinding jobs through our partner lane', insurance: true, credential: true },
  pressure_washing: { label: 'Pressure Washing', jobs: 'driveway, sidewalk, and siding soft wash jobs', insurance: true, credential: false },
  trash_out_junk: { label: 'Trash-Out & Junk Hauling', jobs: 'trash-out and junk haul-off jobs, with lawful disposal and a dump receipt on every job', insurance: true, credential: false },
  gutters: { label: 'Gutter Cleaning', jobs: 'gutter cleaning jobs', insurance: true, credential: false },
  holiday_lighting: { label: 'Holiday Lighting', jobs: 'holiday lighting install and takedown jobs', insurance: true, credential: false },
  commercial_hoa: { label: 'Commercial / HOA', jobs: 'multi-property and HOA contract work', insurance: true, credential: false },
  property_flip: { label: 'Property Flip Cleanups', jobs: 'real-estate-ready property cleanup jobs', insurance: true, credential: false },
  hardscape: { label: 'Hardscape & Pavers', jobs: 'paver patio, walkway, and retaining wall jobs', insurance: true, credential: false },
  other: { label: 'Other Services', jobs: 'jobs matched to the services you offer, scoped per job after review', insurance: false, credential: false },
};

export function landscaperWelcomeTemplate({ name, email, specialties }: { name: string; email: string; specialties?: string[] | null }): string {
  const esc = (s: string) => s
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  const known = (specialties || []).filter((id) => LANDSCAPER_TRADE_WELCOME[id]);
  const primary = known.length ? LANDSCAPER_TRADE_WELCOME[known[0]] : null;
  const tradeIntro = primary
    ? `<p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">You signed up for <strong>${esc(known.map((id) => LANDSCAPER_TRADE_WELCOME[id].label).join(', '))}</strong>. Operators with your trade get matched first with ${esc(primary.jobs)}.</p>`
    : '';
  const docNote = primary && (primary.insurance || primary.credential)
    ? `<p style="font-size: 14px; line-height: 1.6; margin-bottom: 20px;">For ${esc(primary.label)}${primary.insurance ? ', verified and unexpired insurance must be on file before assignments' : ''}${primary.insurance && primary.credential ? ', and ' : ''}${primary.credential ? 'your trade credentials are reviewed during approval' : ''}. Upload what you have in the wizard and we will tell you exactly what is still needed.</p>`
    : '';
  const finalStep = primary
    ? `Start receiving ${esc(primary.label)} jobs`
    : 'Start receiving premium landscaping jobs';
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Welcome to GreenScape Lux</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: ${globalEmailStyles.backgroundColor}; color: ${globalEmailStyles.textColor}; font-family: Arial, sans-serif;">
      <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
        ${createEmailHeader()}
        <div style="background: ${globalEmailStyles.containerBg}; padding: 40px; border-radius: 12px; border: 1px solid ${globalEmailStyles.borderColor};">
          <h2 style="color: ${globalEmailStyles.textColor}; font-size: 28px; margin: 0 0 20px 0; text-align: center;">Welcome to GreenScape Lux</h2>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Dear ${name},</p>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Welcome to the GreenScape Lux professional network! Your application has been received.</p>
          ${tradeIntro}
          ${docNote}
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;"><strong>Next Steps:</strong></p>
          <ul style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">
            <li>Set up your business details in the Professional Setup wizard</li>
            <li>Upload required documentation</li>
            <li>Wait for admin approval</li>
            <li>${finalStep}</li>
          </ul>
          <p style="font-size: 14px; color: ${globalEmailStyles.secondaryTextColor}; margin-top: 30px;">Email: ${email}</p>
        </div>
        ${createEmailFooter()}
      </div>
    </body>
    </html>
  `;
}
export function partnerWelcomeTemplate({ name, email, company, partnerType }: { name: string; email: string; company?: string | null; partnerType?: string | null }): string {
  const esc = (s: string) => s
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  const safeName = esc(name);
  const safeEmail = esc(email);
  const safeCompany = company ? esc(company) : '';
  // Type-catered variants (Dec 25, 2026). partner_type is chosen on the
  // signup form and stored on the partner profile (canonical values:
  // 'Realtor', 'Property manager', 'HOA / community manager',
  // 'Landlord / investor', 'Other partner'). Realtors lead with the closing
  // gift; property managers lead with bulk submit and turnovers; every other
  // type (or unset) gets the original generic copy unchanged. No partner
  // compensation copy, no coverage claims, no slot promises in any variant.
  const typeKey = (partnerType || '').trim().toLowerCase().replaceAll('_', ' ');
  const isRealtor = typeKey === 'realtor';
  const isPropertyManager = typeKey === 'property manager';
  const intro = isRealtor
    ? 'Your partner account is ready. Your dashboard is built for realtors who need a client\'s yard handled without chasing contractors, from listing prep to the closing gift.'
    : isPropertyManager
      ? 'Your partner account is ready. Your dashboard is built for property managers who need turnovers and recurring yard work handled across every property, without chasing contractors.'
      : 'Your partner account is ready. Your dashboard is built for realtors and property managers who need a yard handled without chasing contractors.';
  const giftBox = `
          <div style="background: #222222; padding: 20px; border-radius: 8px; margin: 20px 0; border: 1px solid ${globalEmailStyles.borderColor};">
            <p style="margin: 0 0 10px 0; color: ${globalEmailStyles.textColor}; font-weight: bold;">A closing gift for your buyers:</p>
            <p style="margin: 0; font-size: 16px; line-height: 1.6;">The first cut is free for your buyer at closing, funded by GreenScape Lux. One per property, mowing only. It is a simple way to hand your buyer a yard that already looks cared for.</p>
          </div>`;
  const bulkLead = isPropertyManager ? `
          <div style="background: #222222; padding: 20px; border-radius: 8px; margin: 20px 0; border: 1px solid ${globalEmailStyles.borderColor};">
            <p style="margin: 0 0 10px 0; color: ${globalEmailStyles.textColor}; font-weight: bold;">Built for turnovers:</p>
            <p style="margin: 0; font-size: 16px; line-height: 1.6;">Submit up to 25 properties in one go, one address per line, and track every property from submission to done in one dashboard. No group texts, no chasing a different contractor for every door.</p>
          </div>` : '';
  const leadBlock = isRealtor ? giftBox : bulkLead;
  const capabilityItems = isPropertyManager
    ? `<li>Submit up to 25 properties in one go, one address per line, built for turnovers</li>
            <li>Track every request from submission to done, all in one place</li>
            <li>Submit a single property in minutes, with photos</li>`
    : isRealtor
      ? `<li>Submit a property in minutes, with photos</li>
            <li>Track every request from submission to done, all in one place</li>
            <li>Have several closings at once? Submit up to 25 properties in one go, one address per line</li>`
      : `<li>Submit a property in minutes, with photos</li>
            <li>Have several closings or turnovers at once? Submit up to 25 properties in one go, one address per line</li>
            <li>Track every request from submission to done, all in one place</li>`;
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Welcome to GreenScape Lux</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: ${globalEmailStyles.backgroundColor}; color: ${globalEmailStyles.textColor}; font-family: Arial, sans-serif;">
      <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
        ${createEmailHeader()}
        <div style="background: ${globalEmailStyles.containerBg}; padding: 40px; border-radius: 12px; border: 1px solid ${globalEmailStyles.borderColor};">
          <h2 style="color: ${globalEmailStyles.textColor}; font-size: 28px; margin: 0 0 20px 0; text-align: center;">Welcome to GreenScape Lux</h2>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Dear ${safeName},</p>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">${intro}</p>
          ${leadBlock}
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;"><strong>What you can do in your dashboard:</strong></p>
          <ul style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">
            ${capabilityItems}
          </ul>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;"><strong>How it works:</strong></p>
          <ol style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">
            <li>You submit the property with photos</li>
            <li>We review it and send the homeowner a photo quote with a clear price</li>
            <li>The homeowner prepays, a vetted local operator does the work, and you get notified at each step</li>
          </ol>
          ${isRealtor ? '' : giftBox}
          <div style="text-align: center; margin: 30px 0;">
            <a href="https://greenscapelux.com/partner-dashboard" style="display: inline-block; background: ${globalEmailStyles.textColor}; color: #000000; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px;">Open Your Partner Dashboard</a>
          </div>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Questions? Call or text us at (980) 746-3836, or email support.team@greenscapelux.com and a real person will get back to you.</p>
          ${safeCompany ? `<p style="font-size: 14px; color: ${globalEmailStyles.secondaryTextColor}; margin-top: 30px;">Company: ${safeCompany}</p>` : ''}
          <p style="font-size: 14px; color: ${globalEmailStyles.secondaryTextColor}; margin-top: 10px;">Email: ${safeEmail}</p>
        </div>
        ${createEmailFooter()}
      </div>
    </body>
    </html>
  `;
}
export function jobCompletionTemplate({ name, landscaperName, jobTitle, completionDate }: {
  name: string; 
  landscaperName: string; 
  jobTitle: string; 
  completionDate: string; 
}): string {
  const formattedDate = new Date(completionDate).toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Job Completed - GreenScape Lux</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: ${globalEmailStyles.backgroundColor}; color: ${globalEmailStyles.textColor}; font-family: Arial, sans-serif;">
      <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
        ${createEmailHeader()}
        <div style="background: ${globalEmailStyles.containerBg}; padding: 40px; border-radius: 12px; border: 1px solid ${globalEmailStyles.borderColor};">
          <h2 style="color: ${globalEmailStyles.textColor}; font-size: 28px; margin: 0 0 20px 0; text-align: center;">Job Completed Successfully</h2>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Dear ${name},</p>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Your landscaping job has been completed successfully!</p>
          <div style="background: #222222; padding: 20px; border-radius: 8px; margin: 20px 0; border: 1px solid ${globalEmailStyles.borderColor};">
            <p style="margin: 0 0 10px 0; color: ${globalEmailStyles.textColor}; font-weight: bold;">Completion Details:</p>
            <p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Service: ${jobTitle}</p>
            <p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Completed by: ${landscaperName}</p>
            <p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Completed on: ${formattedDate}</p>
          </div>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">We hope you're satisfied with the work. Please consider leaving a review for ${landscaperName}.</p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="https://greenscapelux.com/client-dashboard" style="display: inline-block; background: ${globalEmailStyles.textColor}; color: #000000; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px;">Leave a Review</a>
          </div>
        </div>
        ${createEmailFooter()}
      </div>
    </body>
    </html>
  `;
}

export function appointmentReminderTemplate({ name, landscaperName, jobTitle, appointmentDate }: { 
  name: string; 
  landscaperName: string; 
  jobTitle: string; 
  appointmentDate: string; 
}): string {
  const formattedDate = new Date(appointmentDate).toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
  
  const formattedTime = new Date(appointmentDate).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  });

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Appointment Reminder - GreenScape Lux</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: ${globalEmailStyles.backgroundColor}; color: ${globalEmailStyles.textColor}; font-family: Arial, sans-serif;">
      <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
        ${createEmailHeader()}
        <div style="background: ${globalEmailStyles.containerBg}; padding: 40px; border-radius: 12px; border: 1px solid ${globalEmailStyles.borderColor};">
          <h2 style="color: ${globalEmailStyles.textColor}; font-size: 28px; margin: 0 0 20px 0; text-align: center;">Appointment Reminder</h2>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Dear ${name},</p>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">This is a friendly reminder about your upcoming landscaping appointment tomorrow.</p>
          <div style="background: #222222; padding: 20px; border-radius: 8px; margin: 20px 0; border: 1px solid ${globalEmailStyles.borderColor};">
            <p style="margin: 0 0 10px 0; color: ${globalEmailStyles.textColor}; font-weight: bold;">Appointment Details:</p>
            <p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Service: ${jobTitle}</p>
            <p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Landscaper: ${landscaperName}</p>
            <p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Date: ${formattedDate}</p>
            <p style="margin: 5px 0; color: ${globalEmailStyles.secondaryTextColor};">Time: ${formattedTime}</p>
          </div>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Please ensure someone is available at the property during the scheduled time.</p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="https://greenscapelux.com/client-dashboard" style="display: inline-block; background: ${globalEmailStyles.textColor}; color: #000000; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px;">View Details</a>
          </div>
        </div>
        ${createEmailFooter()}
      </div>
    </body>
    </html>
  `;
}
/**
 * Operator onboarding checklist email (Dec 26, 2026). The items are the REAL
 * computed checklist (supabase/functions/_shared/onboardingChecklist.ts)
 * rendered at send time by onboarding-checklist-email: checkmarks on done
 * items, the specific reason on missing items, and one button per missing
 * item deep-linking to the dashboard step that completes it. Hrefs arrive
 * absolute. No job-volume or slot promises, no licensed/insured claims
 * about GreenScape Lux; completing the checklist is paperwork completion,
 * and the copy says approval is a separate step.
 */
export interface OnboardingChecklistEmailItem {
  label: string;
  done: boolean;
  reason: string | null;
  detail: string | null;
  href: string;
}

export function onboardingChecklistTemplate({ name, items, doneCount, totalCount }: {
  name: string;
  items: OnboardingChecklistEmailItem[];
  doneCount: number;
  totalCount: number;
}): string {
  const esc = (s: string) => s
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  const rows = items.map((item) => {
    if (item.done) {
      return `
          <div style="padding: 14px 16px; border: 1px solid ${globalEmailStyles.borderColor}; border-radius: 8px; margin-bottom: 10px; background: #181818;">
            <p style="margin: 0; font-size: 16px; color: ${globalEmailStyles.textColor};">&#10003; ${esc(item.label)}${item.detail ? ` <span style="color: ${globalEmailStyles.secondaryTextColor}; font-size: 14px;">— ${esc(item.detail)}</span>` : ''}</p>
          </div>`;
    }
    return `
          <div style="padding: 14px 16px; border: 1px solid #7f1d1d; border-radius: 8px; margin-bottom: 10px; background: #181818;">
            <p style="margin: 0 0 4px 0; font-size: 16px; color: #f87171;">&#9675; ${esc(item.label)}</p>
            ${item.reason ? `<p style="margin: 0 0 10px 0; font-size: 14px; color: ${globalEmailStyles.secondaryTextColor}; line-height: 1.5;">${esc(item.reason)}</p>` : ''}
            <a href="${esc(item.href)}" style="display: inline-block; background: ${globalEmailStyles.textColor}; color: #000000; padding: 10px 18px; text-decoration: none; border-radius: 6px; font-weight: bold; font-size: 14px;">Complete this step</a>
          </div>`;
  }).join('');
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Finish Your GreenScape Lux Setup</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: ${globalEmailStyles.backgroundColor}; color: ${globalEmailStyles.textColor}; font-family: Arial, sans-serif;">
      <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
        ${createEmailHeader()}
        <div style="background: ${globalEmailStyles.containerBg}; padding: 40px; border-radius: 12px; border: 1px solid ${globalEmailStyles.borderColor};">
          <h2 style="color: ${globalEmailStyles.textColor}; font-size: 28px; margin: 0 0 20px 0; text-align: center;">Finish Your Setup</h2>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Dear ${esc(name)},</p>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Your GreenScape Lux operator checklist is <strong>${doneCount} of ${totalCount} complete</strong>. This list is pulled from your account as it stands right now — finish the open steps below and your paperwork is complete. Account approval by our team is a separate final step after that.</p>
          ${rows}
          <p style="font-size: 14px; line-height: 1.6; color: ${globalEmailStyles.secondaryTextColor}; margin-top: 24px;">Questions? Call or text us at (980) 746-3836 and we will walk you through any step.</p>
        </div>
        ${createEmailFooter()}
      </div>
    </body>
    </html>
  `;
}

// ═══════════════════════════════════════════════════════════════════════
// JOB MESSAGE NOTIFICATIONS — Dec 26, 2026. Sent by the job-message-notify
// Edge Function when a human posts in a job thread, so a message reaches
// the other side by EMAIL instead of waiting for a sign-in. Short
// notification only: job reference, who posted, a brief preview (the
// same 140-char preview the in-app notification uses), and the link.
// User-generated strings are escaped before interpolation.
// ═══════════════════════════════════════════════════════════════════════

const escHtml = (s: string) => s
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

export function jobMessageNotificationTemplate({ name, senderName, jobRef, serviceLabel, excerpt, dashboardUrl }: {
  name: string;
  senderName: string;
  jobRef: string;
  serviceLabel?: string | null;
  excerpt?: string | null;
  dashboardUrl: string;
}): string {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>New Job Message - GreenScape Lux</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: ${globalEmailStyles.backgroundColor}; color: ${globalEmailStyles.textColor}; font-family: Arial, sans-serif;">
      <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
        ${createEmailHeader()}
        <div style="background: ${globalEmailStyles.containerBg}; padding: 40px; border-radius: 12px; border: 1px solid ${globalEmailStyles.borderColor};">
          <h2 style="color: ${globalEmailStyles.textColor}; font-size: 28px; margin: 0 0 20px 0; text-align: center;">You Have a New Job Message</h2>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Dear ${escHtml(name)},</p>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">${escHtml(senderName)} sent you a message about job <strong>${escHtml(jobRef)}</strong>${serviceLabel ? ` (${escHtml(serviceLabel)})` : ''}.</p>
          ${excerpt ? `<div style="background: #222222; padding: 20px; border-radius: 8px; margin: 20px 0; border: 1px solid ${globalEmailStyles.borderColor};"><p style="margin: 0; font-size: 15px; line-height: 1.6; color: ${globalEmailStyles.secondaryTextColor};">&ldquo;${escHtml(excerpt)}&rdquo;</p></div>` : ''}
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Open your dashboard to read the full message and reply.</p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${escHtml(dashboardUrl)}" style="display: inline-block; background: ${globalEmailStyles.textColor}; color: #000000; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px;">View Message</a>
          </div>
        </div>
        ${createEmailFooter()}
      </div>
    </body>
    </html>
  `;
}

export function jobMessageAdminAlertTemplate({ jobRef, senderName, senderRole, serviceLabel, excerpt, adminUrl }: {
  jobRef: string;
  senderName: string;
  senderRole: string;
  serviceLabel?: string | null;
  excerpt?: string | null;
  adminUrl: string;
}): string {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>New Job Message (Admin Alert) - GreenScape Lux</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: ${globalEmailStyles.backgroundColor}; color: ${globalEmailStyles.textColor}; font-family: Arial, sans-serif;">
      <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
        ${createEmailHeader()}
        <div style="background: ${globalEmailStyles.containerBg}; padding: 40px; border-radius: 12px; border: 1px solid ${globalEmailStyles.borderColor};">
          <h2 style="color: ${globalEmailStyles.textColor}; font-size: 28px; margin: 0 0 20px 0; text-align: center;">New Job Message Posted</h2>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">A ${escHtml(senderRole)} (${escHtml(senderName)}) just posted a message on job <strong>${escHtml(jobRef)}</strong>${serviceLabel ? ` (${escHtml(serviceLabel)})` : ''}. This alert exists so no client or landscaper thread can sit unseen.</p>
          ${excerpt ? `<div style="background: #222222; padding: 20px; border-radius: 8px; margin: 20px 0; border: 1px solid ${globalEmailStyles.borderColor};"><p style="margin: 0; font-size: 15px; line-height: 1.6; color: ${globalEmailStyles.secondaryTextColor};">&ldquo;${escHtml(excerpt)}&rdquo;</p></div>` : ''}
          <div style="text-align: center; margin: 30px 0;">
            <a href="${escHtml(adminUrl)}" style="display: inline-block; background: ${globalEmailStyles.textColor}; color: #000000; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px;">Open Admin Messages</a>
          </div>
        </div>
        ${createEmailFooter()}
      </div>
    </body>
    </html>
  `;
}

// ═══════════════════════════════════════════════════════════════════════
// PAYMENT NOTIFICATION TEMPLATES (Dec 26, 2026) — fired by the
// stripe-webhook via _shared/paymentNotify.ts. Before this, a
// successful payment and a failed payment both notified NOBODY: the
// webhook only flipped database state (silent-failure audit, Dec 26).
// ═══════════════════════════════════════════════════════════════════════

export function paymentReceivedTemplate({ name, jobRef, serviceLabel, amountDisplay, dashboardUrl }: {
  name: string;
  jobRef: string;
  serviceLabel?: string | null;
  amountDisplay?: string | null;
  dashboardUrl: string;
}): string {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Payment Received - GreenScape Lux</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: ${globalEmailStyles.backgroundColor}; color: ${globalEmailStyles.textColor}; font-family: Arial, sans-serif;">
      <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
        ${createEmailHeader()}
        <div style="background: ${globalEmailStyles.containerBg}; padding: 40px; border-radius: 12px; border: 1px solid ${globalEmailStyles.borderColor};">
          <h2 style="color: ${globalEmailStyles.textColor}; font-size: 28px; margin: 0 0 20px 0; text-align: center;">Payment Received</h2>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Dear ${escHtml(name)},</p>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">We received your payment${amountDisplay ? ` of <strong>${escHtml(amountDisplay)}</strong>` : ''} for job <strong>${escHtml(jobRef)}</strong>${serviceLabel ? ` (${escHtml(serviceLabel)})` : ''}. Thank you!</p>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">What happens next: your job is confirmed and will be scheduled. We will let you know as soon as a landscaper is assigned and again when work is on the way. You can follow everything from your dashboard.</p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${escHtml(dashboardUrl)}" style="display: inline-block; background: ${globalEmailStyles.textColor}; color: #000000; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px;">View Your Job</a>
          </div>
        </div>
        ${createEmailFooter()}
      </div>
    </body>
    </html>
  `;
}

export function paymentFailedTemplate({ name, jobRef, serviceLabel, amountDisplay, dashboardUrl }: {
  name: string;
  jobRef: string;
  serviceLabel?: string | null;
  amountDisplay?: string | null;
  dashboardUrl: string;
}): string {
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Payment Failed - GreenScape Lux</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: ${globalEmailStyles.backgroundColor}; color: ${globalEmailStyles.textColor}; font-family: Arial, sans-serif;">
      <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
        ${createEmailHeader()}
        <div style="background: ${globalEmailStyles.containerBg}; padding: 40px; border-radius: 12px; border: 1px solid ${globalEmailStyles.borderColor};">
          <h2 style="color: ${globalEmailStyles.textColor}; font-size: 28px; margin: 0 0 20px 0; text-align: center;">Your Payment Did Not Go Through</h2>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Dear ${escHtml(name)},</p>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">We tried to process your payment${amountDisplay ? ` of <strong>${escHtml(amountDisplay)}</strong>` : ''} for job <strong>${escHtml(jobRef)}</strong>${serviceLabel ? ` (${escHtml(serviceLabel)})` : ''}, but it was declined. Your booking is not confirmed yet.</p>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">How to fix it: open your dashboard, update your payment method, and retry the payment. If your bank declined the charge, you may need to approve it with them first. Questions? Just reply to this email.</p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${escHtml(dashboardUrl)}" style="display: inline-block; background: ${globalEmailStyles.textColor}; color: #000000; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px;">Update Payment Method</a>
          </div>
        </div>
        ${createEmailFooter()}
      </div>
    </body>
    </html>
  `;
}

export function invoiceReceiptTemplate({ name, jobRef, lines, dashboardUrl }: {
  name: string;
  jobRef: string;
  lines: Array<{ label: string; value: string }>;
  dashboardUrl: string;
}): string {
  const rows = lines.map((l) => `
          <div style="display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid #222222;">
            <span style="color: ${globalEmailStyles.secondaryTextColor}; font-size: 15px;">${escHtml(l.label)}</span>
            <span style="font-size: 15px; font-weight: 600;">${escHtml(l.value)}</span>
          </div>`).join('');
  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Your Receipt - GreenScape Lux</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: ${globalEmailStyles.backgroundColor}; color: ${globalEmailStyles.textColor}; font-family: Arial, sans-serif;">
      <div style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
        ${createEmailHeader()}
        <div style="background: ${globalEmailStyles.containerBg}; padding: 40px; border-radius: 12px; border: 1px solid ${globalEmailStyles.borderColor};">
          <h2 style="color: ${globalEmailStyles.textColor}; font-size: 28px; margin: 0 0 20px 0; text-align: center;">Your Receipt</h2>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Dear ${escHtml(name)},</p>
          <p style="font-size: 16px; line-height: 1.6; margin-bottom: 20px;">Here is the receipt summary for job <strong>${escHtml(jobRef)}</strong> that you requested from your payments page.</p>
          <div style="background: #222222; padding: 20px; border-radius: 8px; margin: 20px 0; border: 1px solid ${globalEmailStyles.borderColor};">
            ${rows}
          </div>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${escHtml(dashboardUrl)}" style="display: inline-block; background: ${globalEmailStyles.textColor}; color: #000000; padding: 15px 30px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px;">View in Dashboard</a>
          </div>
        </div>
        ${createEmailFooter()}
      </div>
    </body>
    </html>
  `;
}
