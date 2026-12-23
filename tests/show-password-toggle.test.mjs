import assert from 'node:assert'; import { readFileSync } from 'node:fs';
const r = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

// Dec 22, 2026 (Carlos): every GSL login password field gets a show/hide
// eye toggle so a stale password-manager autofill can be seen and fixed
// on the phone. Shared component contract: type="button" (never submits),
// accessible Show/Hide password label, 44px minimum tap target.
const toggle = r('src/components/ui/password-toggle.tsx');
assert(toggle.includes('type="button"'), 'toggle must be type=button so it never submits');
assert(toggle.includes("'Hide password' : 'Show password'"), 'toggle needs the accessible Show/Hide label');
assert(toggle.includes('min-w-[44px]') && toggle.includes('min-h-[44px]'), 'toggle must be a 44px tap target');
assert(toggle.includes('EyeOff') && toggle.includes('Eye'), 'toggle must swap Eye/EyeOff icons');
assert(toggle.includes("? 'text' : 'password'") || toggle.includes('show ?'), 'toggle docs must describe the type switch');

// Every auth surface must use the shared toggle and switch its password
// input type from the same state.
const surfaces = {
  'portal login (client/landscaper/partner)': 'src/components/auth/UnifiedPortalAuth.tsx',
  'unified auth page': 'src/components/auth/UnifiedAuthPage.tsx',
  'consolidated auth (unified login)': 'src/components/auth/ConsolidatedAuth.tsx',
  'admin login': 'src/pages/AdminLogin.tsx',
  'conference room login': 'src/pages/ConferenceRoom.tsx',
  'reset password': 'src/pages/ResetPassword.tsx',
  'admin user creator': 'src/components/admin/AdminUserCreator.tsx',
};
for (const [name, path] of Object.entries(surfaces)) {
  const src = r(path);
  assert(src.includes('PasswordVisibilityToggle'), `${name} is missing PasswordVisibilityToggle`);
  assert(/show\w* \? 'text' : 'password'|show\w* \? "text" : "password"/.test(src), `${name} password input does not switch type`);
  assert(!/onClick=\{\(\) => setShow\w+\(!/.test(src) || src.includes('PasswordVisibilityToggle'), `${name} still hand-rolls a toggle`);
}

// Portal login: login, signup, and confirm fields each toggle (3 uses).
const portal = r('src/components/auth/UnifiedPortalAuth.tsx');
assert((portal.match(/<PasswordVisibilityToggle/g) || []).length >= 3, 'portal auth needs toggles on login + signup + confirm');

// FormField renders the toggle for type="password", which covers the
// client sign-up form's password and confirm fields.
const field = r('src/components/ui/form-field.tsx');
assert(field.includes('PasswordVisibilityToggle') && field.includes("showPassword ? 'text' : 'password'"), 'FormField password toggle regressed');
const signup = r('src/components/ClientSignUp.tsx');
assert((signup.match(/type="password"/g) || []).length >= 2, 'client sign-up must keep password + confirm FormFields');

// No auth file may keep a bare static password input without a toggle path.
const bare = [
  'src/components/auth/UnifiedPortalAuth.tsx',
  'src/components/auth/UnifiedAuthPage.tsx',
  'src/pages/ConferenceRoom.tsx',
  'src/components/admin/AdminUserCreator.tsx',
];
for (const path of bare) {
  assert(!/type="password"/.test(r(path)), `${path} still has a bare type="password" input`);
}

console.log('show-password-toggle tests passed');
