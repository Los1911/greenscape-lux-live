import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { InternalBoardPanel } from '@/components/admin/InternalBoardPanel';
import { PasswordVisibilityToggle } from '@/components/ui/password-toggle';

// Standalone board-only surface. Dot/Astra sign in here and see only the
// GSL Conference Room — never the admin dashboard, client, or landscaper
// portals. Carlos/admin may also open it; approvals remain Carlos-only (RLS).
export function ConferenceRoomLogin() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (err) { setError('Sign-in failed. Check the username and password Carlos gave you.'); return; }
    navigate('/conference-room', { replace: true });
  }

  // min-h 44px tap targets and text-base (16px) so iOS Safari does not
  // zoom on focus at phone/tablet widths (Dec 22, 2026 mobile audit).
  const input = 'w-full min-h-[44px] bg-gray-900 border border-emerald-500/20 rounded px-3 py-2 text-base text-white';
  return (
    <main className="min-h-screen bg-black text-white flex items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-3 bg-gray-950 border border-emerald-500/15 rounded-lg p-5">
        <h1 className="text-lg font-bold text-emerald-300">GSL Conference Room</h1>
        <p className="text-sm text-gray-400">Private room for Carlos, Muse, Dot, and Astra. Board-only access.</p>
        {error && <p className="text-sm text-red-400">{error}</p>}
        <input className={input} type="email" autoComplete="username" placeholder="Username (email)"
          value={email} onChange={(e) => setEmail(e.target.value)} required />
        <div className="relative">
          <input className={`${input} pr-12`} type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Password"
            value={password} onChange={(e) => setPassword(e.target.value)} required />
          <PasswordVisibilityToggle show={showPassword} onToggle={() => setShowPassword(v => !v)} />
        </div>
        <button disabled={busy} className="w-full min-h-[44px] px-4 py-2 rounded bg-emerald-600 text-white text-sm disabled:opacity-50">
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  );
}

export function ConferenceRoomPage() {
  const navigate = useNavigate();
  async function signOut() {
    await supabase.auth.signOut();
    navigate('/conference-room-login', { replace: true });
  }
  return (
    <main className="min-h-screen bg-black text-white">
      <div className="flex items-center justify-between px-4 pt-4 max-w-screen-xl mx-auto">
        <span className="text-sm text-gray-400">GreenScape Lux</span>
        <button onClick={signOut} className="inline-flex min-h-[44px] items-center px-2 text-sm text-red-400 hover:text-red-300">Sign out</button>
      </div>
      <div className="max-w-screen-xl mx-auto"><InternalBoardPanel /></div>
    </main>
  );
}
export default ConferenceRoomPage;
