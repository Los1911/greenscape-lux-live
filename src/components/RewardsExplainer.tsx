import React from 'react';
import { Link } from 'react-router-dom';
import { Gift, Users, BadgeDollarSign } from 'lucide-react';

const cards = [
  {
    icon: Gift,
    title: 'Start with 300 points',
    body: 'Worth $3 toward your second service. No referral code needed.',
  },
  {
    icon: Users,
    title: 'Know a neighbor?',
    body: 'Share your code. Your neighbor starts with 300 points too.',
  },
  {
    icon: BadgeDollarSign,
    title: 'Earn 500 points',
    body: 'Worth $5 after your neighbor completes $100 in paid services.',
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
        New clients start with 300 points. Refer a neighbor and earn 500 points.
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
        Points are service credit. Details are in our Terms.
      </p>
      <p className="mt-6 text-xl font-semibold text-white">Who in Charlotte should get their yard handled next?</p>
    </div>
  </section>
);

export default RewardsExplainer;
