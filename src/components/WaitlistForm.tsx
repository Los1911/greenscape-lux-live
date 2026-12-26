import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { getAttributionStamp } from '@/lib/sourceAttribution';
import { CheckCircle2, Loader2 } from 'lucide-react';

export type WaitlistLane = 'homeowner' | 'operator';

const US_STATES = [
  'AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME',
  'MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI',
  'SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY',
];

const inputCls =
  'w-full min-h-[44px] rounded-xl bg-gray-800/50 border border-emerald-500/30 text-white text-base px-3 py-2 placeholder:text-slate-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400';
const labelCls = 'block text-white text-sm font-medium mb-1.5';
const laneBtn = (active: boolean) =>
  `min-h-[44px] flex-1 rounded-full px-4 py-2 font-semibold text-base focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black ${
    active ? 'bg-emerald-500 text-black' : 'border-2 border-emerald-400 text-emerald-300 hover:bg-emerald-500/10'
  }`;

interface WaitlistFormProps {
  initialLane?: WaitlistLane;
}

/**
 * Nationwide waitlist capture (Dec 23, 2026): writes to the existing
 * expansion_waitlist table. Requires the prepared migration
 * supabase/migrations/20261223_expansion_waitlist_nationwide.sql
 * (city / state / lane columns + public insert policy) to be applied
 * before submissions can succeed. On any insert error the form says so
 * plainly and points to the phone line. It never fakes success.
 */
export default function WaitlistForm({ initialLane = 'homeowner' }: WaitlistFormProps) {
  const [lane, setLane] = useState<WaitlistLane>(initialLane);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [zip, setZip] = useState('');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!/^\d{5}$/.test(zip.trim())) {
      setErrorMsg('Please enter a 5 digit ZIP code.');
      return;
    }
    setLoading(true);
    try {
      const { error } = await supabase.from('expansion_waitlist').insert({
        email: email.trim(),
        full_name: fullName.trim(),
        city: city.trim(),
        state,
        zip_code: zip.trim(),
        lane,
        // Source attribution (Dec 26, 2026): first-touch UTMs/referrer.
        ...getAttributionStamp(),
      });
      if (error) throw error;
      setSuccess(true);
    } catch {
      setErrorMsg(
        'We could not save that just now. Please try again, or call or text 980-746-3836 and we will add you by hand.'
      );
    } finally {
      setLoading(false);
    }
  };

  if (success) {
    return (
      <div className="text-center py-6 space-y-3" role="status">
        <CheckCircle2 className="w-14 h-14 text-emerald-500 mx-auto" />
        <h3 className="text-2xl font-bold text-emerald-400">You are on the list</h3>
        <p className="text-slate-300">
          Thanks for joining the {lane === 'homeowner' ? 'homeowner' : 'operator'} waitlist for {city}, {state}. We
          launch city by city, and we will email you if your city opens. Joining the waitlist is not a booking and promises no service date.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate={false}>
      <div className="flex flex-col sm:flex-row gap-3" role="group" aria-label="I am joining as">
        <button type="button" className={laneBtn(lane === 'homeowner')} aria-pressed={lane === 'homeowner'} onClick={() => setLane('homeowner')}>
          I am a homeowner
        </button>
        <button type="button" className={laneBtn(lane === 'operator')} aria-pressed={lane === 'operator'} onClick={() => setLane('operator')}>
          I am an operator
        </button>
      </div>

      <div>
        <label htmlFor="waitlist-name" className={labelCls}>Full name *</label>
        <input id="waitlist-name" className={inputCls} autoComplete="name" required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Your name" />
      </div>

      <div>
        <label htmlFor="waitlist-email" className={labelCls}>Email *</label>
        <input id="waitlist-email" className={inputCls} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="your@email.com" />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="sm:col-span-1">
          <label htmlFor="waitlist-city" className={labelCls}>City *</label>
          <input id="waitlist-city" className={inputCls} autoComplete="address-level2" required value={city} onChange={(e) => setCity(e.target.value)} placeholder="City" />
        </div>
        <div>
          <label htmlFor="waitlist-state" className={labelCls}>State *</label>
          <select id="waitlist-state" className={inputCls} autoComplete="address-level1" required value={state} onChange={(e) => setState(e.target.value)}>
            <option value="" disabled>State</option>
            {US_STATES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="waitlist-zip" className={labelCls}>ZIP *</label>
          <input id="waitlist-zip" className={inputCls} inputMode="numeric" autoComplete="postal-code" required maxLength={5} value={zip} onChange={(e) => setZip(e.target.value.replace(/\D/g, ''))} placeholder="28202" />
        </div>
      </div>

      {errorMsg && (
        <p className="text-red-300 text-sm" role="alert">{errorMsg}</p>
      )}

      <button
        type="submit"
        disabled={loading}
        className="w-full min-h-[52px] inline-flex items-center justify-center bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-lg rounded-full px-6 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:opacity-60"
      >
        {loading ? (
          <>
            <Loader2 className="w-5 h-5 mr-2 animate-spin" /> Joining...
          </>
        ) : (
          'Join the waitlist'
        )}
      </button>
      <p className="text-slate-400 text-sm text-center">
        We launch city by city. Charlotte is live first. Joining the waitlist is not a booking and promises no service date.
      </p>
    </form>
  );
}
