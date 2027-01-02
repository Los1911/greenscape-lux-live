import { describe, expect, it } from 'vitest';
import {
  buildClientImportLink,
  buildClientImportTextMessage,
  buildOperatorInviteLink,
  buildOperatorInviteTextMessage,
  operatorInviteLinkPath,
} from './operatorInvites';

describe('operatorInvites link building', () => {
  it('builds the client import link on the import path, never the referral path', () => {
    // Jan 2, 2027 rule 3: import signups must not create referral
    // attribution, so the import link carries its own import parameter.
    expect(buildClientImportLink('gsl-xy99', 'https://greenscapelux.com')).toBe(
      'https://greenscapelux.com/portal-login?mode=signup&import=GSL-XY99',
    );
  });

  it('builds the operator invite path with the landscaper role and the code', () => {
    expect(operatorInviteLinkPath('gsl-xy99')).toBe(
      '/portal-login?mode=signup&role=landscaper&ref=GSL-XY99',
    );
    expect(buildOperatorInviteLink('GSL-XY99', 'https://greenscapelux.com')).toBe(
      'https://greenscapelux.com/portal-login?mode=signup&role=landscaper&ref=GSL-XY99',
    );
  });

  it('returns an empty import link for an unusable code', () => {
    expect(buildClientImportLink('!!', 'https://greenscapelux.com')).toBe('');
  });
});

describe('operatorInvites share messages', () => {
  it('writes an operator invite message with the link and no hyphenated compounds', () => {
    const message = buildOperatorInviteTextMessage({
      inviteeName: 'Darryl Little',
      senderName: 'Brad Green',
      inviteLink: 'https://greenscapelux.com/portal-login?mode=signup&role=landscaper&ref=GSL-XY99',
    });
    expect(message).toContain('Hi Darryl');
    expect(message).toContain('Brad Green');
    expect(message).toContain('ref=GSL-XY99');
    expect(message).not.toContain('—');
  });

  it('writes a client import message that says the account ties to the operator', () => {
    const message = buildClientImportTextMessage({
      senderName: 'Brad Green',
      importLink: 'https://greenscapelux.com/portal-login?mode=signup&import=GSL-XY99',
    });
    expect(message).toContain('ties your account to me');
    expect(message).toContain('import=GSL-XY99');
    expect(message).not.toContain('—');
  });
});
