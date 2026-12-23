import React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Shared show/hide password toggle for every GSL auth form
 * (Dec 22, 2026, Carlos request: phone password managers can autofill a
 * stale saved password, so every login field needs a visible check).
 *
 * Contract: render inside a `relative` wrapper around the password input,
 * give the input right padding (pr-12), and wire `show` to the input's
 * type: type={show ? 'text' : 'password'}. The button is type="button"
 * so it never submits the form, carries an accessible Show/Hide label,
 * and is a 44px minimum tap target at phone/tablet widths.
 */
interface PasswordVisibilityToggleProps {
  show: boolean;
  onToggle: () => void;
  className?: string;
  style?: React.CSSProperties;
}

export function PasswordVisibilityToggle({ show, onToggle, className, style }: PasswordVisibilityToggleProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={show ? 'Hide password' : 'Show password'}
      aria-pressed={show}
      title={show ? 'Hide password' : 'Show password'}
      style={style}
      className={cn(
        'absolute right-0 top-1/2 -translate-y-1/2 inline-flex items-center justify-center',
        'min-w-[44px] min-h-[44px] w-11 h-11 rounded-full',
        'text-emerald-400 hover:text-emerald-300',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400',
        className
      )}
    >
      {show ? <EyeOff className="w-5 h-5" aria-hidden="true" /> : <Eye className="w-5 h-5" aria-hidden="true" />}
    </button>
  );
}

export default PasswordVisibilityToggle;
