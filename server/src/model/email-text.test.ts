import { describe, expect, it } from 'vitest';
import { testEmail } from '../test/ollama.js';
import { cut, emailForModel, stripQuotesAndSignature, tidy } from './email-text.js';

describe('emailForModel', () => {
  it('keeps the sender, subject and date, and the plain text', () => {
    const email = emailForModel(testEmail());
    expect(email).toEqual({
      fromName: 'Pat Recruiter',
      fromAddress: 'pat@acme.example',
      subject: 'Staff PM role at Acme (remote)',
      receivedAt: '2026-11-30T11:30:00.000Z',
      body: 'Hi! We have a Staff PM opportunity at Acme. Are you open to a chat this week?',
    });
  });

  it('turns HTML into text without images, styles, link addresses or quoted replies', () => {
    const html = `<html><head><style>p { color: red }</style><title>Ignored</title></head><body>
      <h1>Your Acme statement</h1>
      <p>Your balance of <b>$42.10</b> is due on <a href="https://acme.example/pay?id=123">Dec 15</a>.</p>
      <img src="https://acme.example/pixel.gif" alt="">
      <table><tr><td>Minimum</td><td>$25.00</td></tr></table>
      <div class="gmail_signature">Pat · Acme Billing</div>
      <div class="gmail_quote">On Mon, Pat wrote:<blockquote>Old message text</blockquote></div>
      <script>alert(1)</script>
    </body></html>`;
    const { body } = emailForModel(testEmail({ html, text: 'the plain version' }));
    expect(body).toContain('Your Acme statement');
    expect(body).toContain('Your balance of $42.10 is due on Dec 15.');
    expect(body).toContain('Minimum');
    expect(body).not.toMatch(/https?:|pixel|color: red|Ignored|alert|Old message|Acme Billing/);
    expect(body).not.toContain('the plain version');
  });

  it('cuts long emails to about 4,000 characters', () => {
    const { body } = emailForModel(testEmail({ text: 'word '.repeat(2_000) }));
    expect(body.length).toBeLessThanOrEqual(4_001);
    expect(body.endsWith('…')).toBe(true);
  });

  it('copes with an email that has no text at all', () => {
    expect(emailForModel(testEmail({ html: null, text: null })).body).toBe('');
  });
});

describe('stripQuotesAndSignature', () => {
  it('drops the quoted history below a reply', () => {
    const text =
      'Sounds good, see you at 3pm on Thursday then.\n\n' +
      'On Mon, Nov 30, 2026 at 9:00 AM Pat Lee <pat@acme.example> wrote:\n> Can we meet Thursday?\n> Pat';
    expect(stripQuotesAndSignature(text).trim()).toBe(
      'Sounds good, see you at 3pm on Thursday then.',
    );
  });

  it('handles the "wrote:" line wrapped onto a second line', () => {
    const text =
      'Thanks, that works for me and for the rest of the team.\n\nOn Mon, Nov 30, 2026 at 9:00 AM Pat Lee\n' +
      '<pat@acme.example> wrote:\nEarlier text';
    expect(stripQuotesAndSignature(text)).not.toContain('Earlier text');
  });

  it('drops Outlook-style history and a signature', () => {
    const outlook =
      'Please see the attached invoice for November services.\n\nFrom: Pat Lee\nSent: Monday\n' +
      'To: You\nSubject: Invoice\n\nOld text';
    expect(stripQuotesAndSignature(outlook)).not.toContain('Old text');
    const signed = 'The form is due Friday, please sign it.\n-- \nPat Lee\nAcme Elementary';
    expect(stripQuotesAndSignature(signed).trim()).toBe('The form is due Friday, please sign it.');
  });

  it('keeps a forwarded message that starts at the top', () => {
    const text = '---------- Forwarded message ---------\nFrom: Acme\nThe actual content';
    expect(stripQuotesAndSignature(text)).toContain('The actual content');
  });
});

describe('tidy and cut', () => {
  it('removes invisible padding and replaces link addresses', () => {
    const padded =
      'Sale\u200c\u200b\u00a0now   on\n\n\n\nhttps://acme.example/a https://acme.example/b\n';
    expect(tidy(padded)).toBe('Sale now on\n\n[link]');
  });

  it('cuts at a word boundary', () => {
    expect(cut('one two three four', 12)).toBe('one two…');
    expect(cut('short', 12)).toBe('short');
  });
});
