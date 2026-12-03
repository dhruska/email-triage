import type { FakeMailbox, FakeMessageInput } from './mailbox.js';

/*
 * Made-up mail for trying the app without a Google account and for browser tests. Every sender
 * is at example.com, and every person and company is invented (Acme and friends).
 */

const HOUR = 60 * 60 * 1000;

/**
 * Bulk-mail headers, signed by the list's domain as Gmail would report it. When the sender's own
 * domain differs (Deals at Acme sends from store.example.com), the signature doesn't match the
 * sender, so one-click isn't trusted, as with a forged email.
 */
const unsubscribe = (list: string) => ({
  'List-Unsubscribe': `<https://${list}.example.com/unsubscribe?u=made-up>, <mailto:unsubscribe@${list}.example.com>`,
  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  'List-Id': `${list} <${list}.example.com>`,
  Precedence: 'bulk',
  'Authentication-Results': `mx.google.com; dkim=pass header.i=@${list}.example.com header.s=s1 header.b=madeup; spf=pass smtp.mailfrom=bounce@${list}.example.com`,
  'DKIM-Signature': `v=1; a=rsa-sha256; c=relaxed/relaxed; d=${list}.example.com; s=s1; h=from:to:subject:date:list-unsubscribe:list-unsubscribe-post; bh=madeup; b=madeup`,
});

/** A list that offers only an email address to unsubscribe, with no link. */
const mailtoOnly = (list: string) => ({
  'List-Unsubscribe': `<mailto:leave@${list}.example.com?subject=Unsubscribe>`,
  'List-Id': `${list} <${list}.example.com>`,
  Precedence: 'bulk',
});

/** Each message's age in hours, then its contents. */
const SAMPLES: Array<[number, Omit<FakeMessageInput, 'receivedAt'>]> = [
  [
    1,
    {
      from: 'Jordan Lee <jordan.lee@example.com>',
      subject: 'Dinner Saturday?',
      text: 'Are you free Saturday around 7? Thinking of the new place on Main.\n\nJordan',
    },
  ],
  [
    2,
    {
      from: 'Acme Security <no-reply@accounts.example.com>',
      subject: 'New sign-in to your Acme account',
      text: 'We noticed a new sign-in to your Acme account from Safari on a Mac. If this was you, there’s nothing to do.',
      headers: { 'Auto-Submitted': 'auto-generated' },
    },
  ],
  [
    3,
    {
      from: 'Acme Weekly <newsletter@acmeweekly.example.com>',
      subject: 'Acme Weekly: 5 ideas for a cozy winter',
      html: '<h1>Acme Weekly</h1><p>Five ideas for a cozy winter, from our editors.</p><p><img src="https://tracker.example.com/pixel.gif?u=made-up" alt="" width="1" height="1"><img src="https://images.example.com/winter.jpg" alt="A snowy cabin" width="480"></p><p><a href="https://acmeweekly.example.com/read">Read more</a></p>',
      labels: ['INBOX', 'UNREAD', 'CATEGORY_PROMOTIONS'],
      headers: unsubscribe('acmeweekly'),
    },
  ],
  [
    5,
    {
      from: 'Acme Store <orders@store.example.com>',
      subject: 'Your Acme order #10482 has shipped',
      text: 'Good news: your order #10482 is on its way. Tracking number 1Z-MADE-UP-0001. Expected Thursday.',
      labels: ['INBOX', 'UNREAD', 'CATEGORY_UPDATES'],
    },
  ],
  [
    6,
    {
      from: 'Acme Store <receipts@store.example.com>',
      subject: 'Receipt for your Acme order #10482',
      text: 'Thanks for your order. Total charged: $42.18 to the card ending 0000.',
      labels: ['INBOX', 'CATEGORY_UPDATES'],
    },
  ],
  [
    8,
    {
      from: 'Riley Chen <riley@talent.example.com>',
      subject: 'Staff PM role at Acme (remote)',
      text: 'Hi! I’m a recruiter at Acme. We have a Staff Product Manager opening, fully remote, paying $180k–$220k. Would you be open to a quick chat this week?',
    },
  ],
  [
    9,
    {
      from: 'Bright Bank <alerts@brightbank.example.com>',
      subject: 'Your November statement is ready',
      text: 'Your statement for the account ending 0000 is ready to view. Payment due December 15.',
      labels: ['INBOX', 'UNREAD', 'CATEGORY_UPDATES'],
    },
  ],
  [
    11,
    {
      from: 'Maple Elementary <office@maple-school.example.org>',
      subject: 'Field trip form due Friday',
      text: 'Reminder: the permission form for the museum field trip is due this Friday.',
    },
  ],
  [
    14,
    {
      from: 'Deals at Acme <deals@store.example.com>',
      subject: 'Ends tonight: 30% off everything',
      html: '<p>Everything is 30% off until midnight.</p><img src="https://images.example.com/sale.png" alt="Sale">',
      labels: ['INBOX', 'UNREAD', 'CATEGORY_PROMOTIONS'],
      headers: unsubscribe('deals'),
    },
  ],
  [
    20,
    {
      from: 'Acme Cloud <no-reply@cloud.example.com>',
      subject: 'Your verification code is 000000',
      text: 'Use 000000 to finish signing in. It expires in 10 minutes.',
      headers: { 'Auto-Submitted': 'auto-generated' },
    },
  ],
  [
    26,
    {
      from: 'Sam Rivera <sam.rivera@example.org>',
      threadId: 'thread-photos',
      subject: 'Re: photos from the trip',
      text: 'These came out great! Sending the rest tonight.',
    },
  ],
  [
    30,
    {
      from: 'Pay Friends <notify@payfriends.example.com>',
      subject: 'You paid Jordan Lee $25.00',
      text: 'You paid Jordan Lee $25.00 for “pizza”.',
      labels: ['INBOX', 'CATEGORY_UPDATES'],
    },
  ],
  [
    34,
    {
      from: 'City Water <billing@citywater.example.com>',
      subject: 'Your water bill is due December 5',
      text: 'Amount due: $61.40, due by {in 2 days}. Autopay is on and will charge your account then.',
    },
  ],
  [
    40,
    {
      from: 'Trail Club <hello@trailclub.example.com>',
      subject: 'December group hikes',
      html: '<p>Join us for three hikes this month.</p>',
      labels: ['INBOX', 'CATEGORY_SOCIAL'],
      headers: unsubscribe('trailclub'),
    },
  ],
  // A conversation: a question, your reply (sent, so never in the inbox), and the answer.
  [
    43,
    {
      from: 'Alex Kim <alex.kim@example.com>',
      threadId: 'thread-hike',
      subject: 'Re: Hike Sunday?',
      text: '8am at the trailhead. I’ll bring coffee.\n\nAlex',
    },
  ],
  [
    44,
    {
      from: 'You <you@example.com>',
      to: 'Alex Kim <alex.kim@example.com>',
      threadId: 'thread-hike',
      subject: 'Re: Hike Sunday?',
      labels: ['SENT'],
      text: 'I’m in. What time?',
    },
  ],
  [
    45,
    {
      from: 'Alex Kim <alex.kim@example.com>',
      threadId: 'thread-hike',
      subject: 'Hike Sunday?',
      labels: ['INBOX'],
      text: 'Want to do the ridge trail Sunday morning?\n\nAlex',
    },
  ],
  [
    47,
    {
      from: 'Acme Shipping <tracking@ship.example.com>',
      subject: 'Delivered: your package is at the front door',
      text: 'Your package was delivered at 2:14 PM.',
      labels: ['INBOX', 'CATEGORY_UPDATES'],
    },
  ],
  [
    52,
    {
      from: 'Prize Center <winner@prizes.example.com>',
      subject: 'You have been selected!!! Claim now',
      text: 'Congratulations, you have been selected for a reward. Claim within 24 hours.',
      labels: ['INBOX', 'UNREAD'],
    },
  ],
  [
    60,
    {
      from: 'Code Forum <digest@forum.example.com>',
      subject: 'Your weekly digest',
      html: '<p>Top threads this week.</p>',
      labels: ['INBOX', 'CATEGORY_FORUMS'],
      headers: unsubscribe('forum'),
    },
  ],
  [
    70,
    {
      from: 'Acme Accounts <security@accounts.example.com>',
      subject: 'Reset your password',
      text: 'Someone asked to reset your Acme password. If it wasn’t you, ignore this email.',
      headers: { 'Auto-Submitted': 'auto-generated' },
    },
  ],
  // What Sam's reply above was answering: sent by you, so it's only in the conversation.
  [
    75,
    {
      from: 'You <you@example.com>',
      to: 'Sam Rivera <sam.rivera@example.org>',
      threadId: 'thread-photos',
      subject: 'photos from the trip',
      labels: ['SENT'],
      text: 'Here are the photos! Let me know if you want the full-size ones.',
    },
  ],
  [
    80,
    {
      from: 'Calendar <calendar-notification@calendar.example.com>',
      subject: 'Reminder: Dentist at 9:00 AM tomorrow',
      text: 'Dentist, 9:00–10:00 AM.',
      headers: { 'Auto-Submitted': 'auto-generated' },
    },
  ],
  [
    96,
    {
      from: 'Morgan Patel <morgan@studio.example.com>',
      subject: 'Quick question about the proposal',
      text: 'Could you send the latest version of the proposal before Wednesday?',
      labels: ['INBOX'],
    },
  ],
  [
    110,
    {
      from: 'Acme Weekly <newsletter@acmeweekly.example.com>',
      subject: 'Acme Weekly: the best of November',
      html: '<p>The best of November.</p>',
      labels: ['INBOX', 'CATEGORY_PROMOTIONS'],
      headers: unsubscribe('acmeweekly'),
    },
  ],
  [
    130,
    {
      from: 'Gadget Hub <news@gadgethub.example.com>',
      subject: 'New arrivals you might like',
      html: '<p>New arrivals.</p>',
      labels: ['INBOX', 'CATEGORY_PROMOTIONS'],
      headers: unsubscribe('gadgethub'),
    },
  ],
  [
    150,
    {
      from: 'Cloud Drive <no-reply@drive.example.com>',
      subject: 'Your storage is 80% full',
      text: 'You’ve used 80% of your storage.',
      labels: ['INBOX', 'CATEGORY_UPDATES'],
    },
  ],
  [
    170,
    {
      from: 'Acme Store <orders@store.example.com>',
      subject: 'Your Acme order #10391 has shipped',
      text: 'Your order #10391 is on its way.',
      labels: ['INBOX', 'CATEGORY_UPDATES'],
    },
  ],
  [
    190,
    {
      from: 'Riley Chen <riley@talent.example.com>',
      subject: 'Following up: Staff PM at Acme',
      text: 'Just following up on my note last week.',
      labels: ['INBOX'],
    },
  ],
  [
    220,
    {
      from: 'Bright Bank <alerts@brightbank.example.com>',
      subject: 'Autopay scheduled for your card',
      text: 'Autopay of $318.27 is scheduled for December 2.',
      labels: ['INBOX', 'CATEGORY_UPDATES'],
    },
  ],
  // Older mail, so the unsubscribe queue has senders with more than one email.
  [
    300,
    {
      from: 'Deals at Acme <deals@store.example.com>',
      subject: 'Flash sale: two days only',
      html: '<p>Two days of deals on everything.</p>',
      labels: ['INBOX', 'CATEGORY_PROMOTIONS'],
      headers: unsubscribe('deals'),
    },
  ],
  [
    400,
    {
      from: 'Gadget Hub <news@gadgethub.example.com>',
      subject: 'Gadget Hub picks of the week',
      html: '<p>This week’s picks.</p>',
      labels: ['INBOX', 'UNREAD', 'CATEGORY_PROMOTIONS'],
      headers: unsubscribe('gadgethub'),
    },
  ],
  [
    500,
    {
      from: 'Neighborhood News <news@neighbors.example.com>',
      subject: 'Neighborhood News: street fair recap',
      text: 'Photos and thanks from the street fair.',
      labels: ['INBOX', 'UNREAD'],
      headers: mailtoOnly('neighbors'),
    },
  ],
  [
    600,
    {
      from: 'Neighborhood News <news@neighbors.example.com>',
      subject: 'Neighborhood News: fall cleanup day',
      text: 'Join us for the fall cleanup.',
      labels: ['INBOX', 'UNREAD'],
      headers: mailtoOnly('neighbors'),
    },
  ],
];

/** Replaces "{in N days}" with that date (YYYY-MM-DD), so due dates stay a few days ahead. */
function datesFrom(now: Date, text: string | undefined): string | undefined {
  return text?.replace(/\{in (\d+) days?\}/g, (_, days: string) =>
    new Date(now.getTime() + Number(days) * 24 * HOUR).toISOString().slice(0, 10),
  );
}

/** Fills a mailbox with the sample mail, dated relative to now. */
export function seedMailbox(mailbox: FakeMailbox, now = new Date()) {
  for (const [hours, message] of [...SAMPLES].reverse()) {
    mailbox.deliver({
      ...message,
      text: datesFrom(now, message.text),
      receivedAt: new Date(now.getTime() - hours * HOUR),
    });
  }
}

/** A new made-up message, for "deliver one more" in development and tests. */
export function sampleNewMessage(now = new Date(), n = 1): FakeMessageInput {
  return {
    from: 'Acme Weekly <newsletter@acmeweekly.example.com>',
    subject: `Acme Weekly: fresh ideas #${n}`,
    html: '<p>Fresh ideas, just in.</p>',
    labels: ['INBOX', 'UNREAD', 'CATEGORY_PROMOTIONS'],
    headers: unsubscribe('acmeweekly'),
    receivedAt: now,
  };
}
