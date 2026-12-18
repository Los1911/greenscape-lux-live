import React from 'react';
import { Link } from 'react-router-dom';
import { Gift, Users, BadgeDollarSign } from 'lucide-react';

const cards = [
  {
    icon: Gift,
    title: 'Start with 300 points',
    body: 'Create your free client account and we save 300 points to your Rewards tab, no referral code needed. They are worth $3 in GreenScape service credit toward your second completed service after your first qualifying service is completed and paid.',
  },
  {
    icon: Users,
    title: 'Know a neighbor?',
    body: 'Share your referral code from your Rewards tab. Your friend gets the new client offer, and we track their progress for you.',
  },
  {
    icon: BadgeDollarSign,
    title: 'Earn 500 points',
    body: 'When your referred client reaches $100 in completed, paid net service charges, you earn 500 points, worth $5 in GreenScape service credit.',
  },
];

const RewardsExplainer: React.FC = () => (
  <section aria-labelledby="rewards-heading" className="px-6 py-16">
    <div className="mx-auto max-w-6xl rounded-3xl border border-emerald-500/30 bg-slate-950/80 p-8 shadow-2xl md:p-12">
      <p className="mb-3 text-sm font-semibold uppercase tracking-[0.2em] text-emerald-400">GreenScape Lux Rewards</p>
      <h2 id="rewards-heading" className="mb-4 text-4xl font-bold text-white md:text-5xl">
        First time with GreenScape Lux?
      </h2>
      <p className="mb-10 max-w-3xl text-lg leading-relaxed text-gray-300">
        Start with a clear quote, prepay, and get before and after proof. Then Rewards helps your second service cost less, and helps you earn credit when neighbors you refer become clients.
      </p>
      <div className="grid gap-6 md:grid-cols-3">
        {cards.map(({ icon: Icon, title, body }) => (
          <article key={title} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
            <Icon className="mb-4 h-9 w-9 text-emerald-400" aria-hidden="true" />
            <h3 className="mb-3 text-2xl font-semibold text-white">{title}</h3>
            <p className="leading-relaxed text-gray-300">{body}</p>
          </article>
        ))}
      </div>
      <div className="mt-10 flex flex-col gap-4 sm:flex-row sm:items-center">
        <Link to="/get-quote" className="rounded-full bg-emerald-500 px-7 py-3 text-center font-semibold text-black transition hover:bg-emerald-400">
          Request My Estimate
        </Link>
        <Link to="/terms" className="font-semibold text-emerald-300 underline-offset-4 hover:underline">
          Read the Rewards terms
        </Link>
      </div>
      <p className="mt-8 text-sm leading-relaxed text-gray-400">
        Rewards are service credit only. One reward per genuinely new client. Tax, tips, materials, pass through costs, canceled, refunded, test, and fraudulent work do not count. Credit redemption is capped at 10 percent of a service charge, cannot be stacked, and expires 12 months after issue. Full rules are in our Terms.
      </p>
      <p className="mt-6 text-xl font-semibold text-white">Who in Charlotte should get their yard handled next?</p>
    </div>
  </section>
);

export default RewardsExplainer;
