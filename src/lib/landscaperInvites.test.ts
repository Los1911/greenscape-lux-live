import { describe, expect, it } from 'vitest';
import {
  buildInviteLink,
  buildInviteTextMessage,
  buildSmsHref,
  firstNameOf,
  inviteChannelLabel,
  inviteStatusLabel,
  validateLandscaperInvite,
  type LandscaperInvite,
} from './landscaperInvites';

describe('landscaperInvites validation', () => {
  it('requires a name and at least one contact channel', () => {
    expect(validateLandscaperInvite({ name: '', email: '', phone: '' })).toMatch(/name/i);
    expect(
      validateLandscaperInvite({ name: 'Drew Lewis', email: '', phone: '' }),
    ).toMatch(/email address or a phone number/i);
  });

  it('accepts email only, phone only, or both', () => {
    expect(
      validateLandscaperInvite({ name: 'Drew Lewis', email: 'drew@example.com', phone: '' }),
    ).toBeNull();
    expect(
      validateLandscaperInvite({ name: 'Drew Lewis', email: '', phone: '(704) 555-0134' }),
    ).toBeNull();
    expect(
      validateLandscaperInvite({
        name: 'Drew Lewis',
        email: 'drew@example.com',
        phone: '7045550134',
      }),
    ).toBeNull();
  });

  it('rejects a malformed email and a short phone number', () => {
    expect(
      validateLandscaperInvite({ name: 'Drew Lewis', email: 'drew@', phone: '' }),
    ).toMatch(/email address looks incomplete/i);
    expect(
      validateLandscaperInvite({ name: 'Drew Lewis', email: '', phone: '555-0134' }),
    ).toMatch(/phone number looks too short/i);
  });
});

describe('landscaperInvites link and message builders', () => {
  it('builds the signup link with the sender referral code attached', () => {
    expect(buildInviteLink('GSL-AB12', 'https://greenscapelux.com')).toBe(
      'https://greenscapelux.com/portal-login?mode=signup&ref=GSL-AB12',
    );
  });

  it('writes the text message in the sender voice with the link inside', () => {
    const message = buildInviteTextMessage({
      inviteeName: 'Drew Lewis',
      senderName: 'Brad Green',
      inviteLink: 'https://greenscapelux.com/portal-login?mode=signup&ref=GSL-AB12',
    });
    expect(message).toContain('Hi Drew, this is Brad Green with GreenScape Lux.');
    expect(message).toContain('ref=GSL-AB12');
    expect(message).toContain('Thanks, Brad');
  });

  it('keeps hyphens and em dashes out of the invite message copy', () => {
    const link = 'https://greenscapelux.com/portal-login?mode=signup&ref=GSL-AB12';
    const message = buildInviteTextMessage({
      inviteeName: 'Drew Lewis',
      senderName: 'Brad Green',
      inviteLink: link,
    });
    // The scan covers the written copy only. The link itself is exempt: the
    // signup route name and the referral code format are fixed strings.
    const copyOnly = message.replace(link, '');
    expect(copyOnly).not.toMatch(/[-—–]/);
  });

  it('builds a tap to text href with the message encoded', () => {
    const href = buildSmsHref('(704) 555-0134', 'Hi Drew, join here: https://x.test/?a=1&b=2');
    expect(href.startsWith('sms:7045550134?&body=')).toBe(true);
    expect(href).toContain(encodeURIComponent('Hi Drew, join here: https://x.test/?a=1&b=2'));
  });

  it('derives first names for greetings', () => {
    expect(firstNameOf('Brad Green')).toBe('Brad');
    expect(firstNameOf('  Carlos  ')).toBe('Carlos');
    expect(firstNameOf('')).toBe('there');
  });
});

describe('landscaperInvites labels', () => {
  const base: LandscaperInvite = {
    id: 'invite-1',
    sender_user_id: 'admin-1',
    sender_name: 'Brad Green',
    referral_code: 'GSL-AB12',
    invitee_name: 'Drew Lewis',
    invitee_email: 'drew@example.com',
    invitee_phone: null,
    email_sent_at: null,
    status: 'sent',
    signed_up_at: null,
    onboarded_at: null,
    created_at: '2026-12-31T00:00:00Z',
  };

  it('labels statuses in plain words', () => {
    expect(inviteStatusLabel('sent')).toBe('Sent');
    expect(inviteStatusLabel('signed_up')).toBe('Signed up');
    expect(inviteStatusLabel('onboarded')).toBe('Onboarded');
  });

  it('labels the channel from what actually happened', () => {
    expect(inviteChannelLabel({ ...base, email_sent_at: '2026-12-31T01:00:00Z' })).toBe(
      'Email sent',
    );
    expect(inviteChannelLabel(base)).toBe('Email ready');
    expect(
      inviteChannelLabel({ ...base, invitee_email: null, invitee_phone: '7045550134' }),
    ).toBe('Text message');
  });
});
