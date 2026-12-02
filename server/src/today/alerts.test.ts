import { describe, expect, it } from 'vitest';
import { alertsFor, type AlertInput, type AlertSettings } from './alerts.js';

const ALL_ON: AlertSettings = {
  alertVip: true,
  alertSecurity: true,
  alertBills: true,
  alertPriority: true,
  vipSenders: ['pat@acme.example', '@school.example'],
};
const TODAY = '2026-12-01';
const LAST_DUE_DAY = '2026-12-04';

const email = (overrides: Partial<AlertInput>): AlertInput => ({
  fromAddress: 'news@shop.example',
  subject: 'Hello',
  category: 'fyi',
  priority: false,
  deadline: null,
  ...overrides,
});
const reasons = (overrides: Partial<AlertInput>, settings = ALL_ON) =>
  alertsFor(email(overrides), settings, TODAY, LAST_DUE_DAY);

describe('alertsFor', () => {
  it('gives no alert for ordinary mail', () => {
    expect(reasons({})).toEqual([]);
  });

  it('alerts for a VIP address or anyone at a VIP domain, whatever the category', () => {
    expect(reasons({ fromAddress: 'Pat@Acme.example', category: 'needs_you' })).toEqual(['vip']);
    expect(reasons({ fromAddress: 'office@school.example', category: 'fyi' })).toEqual(['vip']);
    expect(reasons({ fromAddress: 'pat@other.example' })).toEqual([]);
  });

  it.each([
    'New sign-in to your Acme account',
    'Sign-in attempt from a new device',
    'Security alert: new login from Chrome on Mac',
    'Your password was changed',
    'Reset your password',
    'Suspicious activity on your account',
  ])('alerts for the security email “%s”', (subject) => {
    expect(reasons({ category: 'security', subject })).toEqual(['security']);
  });

  it.each([
    'Your verification code is 123456',
    'Your Acme code is 4821',
    'Two-factor authentication code',
    'One-time passcode for Acme',
  ])('doesn’t alert for the code you asked for: “%s”', (subject) => {
    expect(reasons({ category: 'security', subject })).toEqual([]);
  });

  it('alerts for a sign-in subject only when the email is sorted as Security', () => {
    expect(reasons({ category: 'newsletters', subject: 'New sign-in features' })).toEqual([]);
  });

  it('alerts for a bill from its due date’s window until the end of the due date', () => {
    expect(reasons({ category: 'bills', deadline: '2026-12-01' })).toEqual(['bill-due']);
    expect(reasons({ category: 'bills', deadline: '2026-12-04' })).toEqual(['bill-due']);
    expect(reasons({ category: 'bills', deadline: '2026-12-05' })).toEqual([]);
    expect(reasons({ category: 'bills', deadline: '2026-11-30' })).toEqual([]);
    expect(reasons({ category: 'bills', deadline: null })).toEqual([]);
  });

  it('alerts for a deadline only on bills', () => {
    expect(reasons({ category: 'needs_you', deadline: '2026-12-02' })).toEqual([]);
  });

  it('alerts when the model marks an email priority', () => {
    expect(reasons({ category: 'needs_you', priority: true })).toEqual(['priority']);
  });

  it('gives every reason that applies', () => {
    expect(
      reasons({
        fromAddress: 'pat@acme.example',
        category: 'bills',
        deadline: TODAY,
        priority: true,
      }),
    ).toEqual(['vip', 'bill-due', 'priority']);
  });

  it('leaves out each kind of alert that’s turned off', () => {
    const off: AlertSettings = {
      ...ALL_ON,
      alertVip: false,
      alertSecurity: false,
      alertBills: false,
      alertPriority: false,
    };
    expect(reasons({ fromAddress: 'pat@acme.example' }, off)).toEqual([]);
    expect(reasons({ category: 'security', subject: 'New sign-in' }, off)).toEqual([]);
    expect(reasons({ category: 'bills', deadline: TODAY }, off)).toEqual([]);
    expect(reasons({ priority: true }, off)).toEqual([]);
  });
});
