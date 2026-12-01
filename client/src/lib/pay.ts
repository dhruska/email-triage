import type { RecruiterPay } from '@/api';

const PER: Record<RecruiterPay['period'], string> = {
  year: 'a year',
  month: 'a month',
  hour: 'an hour',
};

/** Pay as people say it: "$180K–$220K a year", "$95 an hour", or "Pay not stated". */
export function payLabel(pay: RecruiterPay | null): string {
  if (!pay || (pay.min === null && pay.max === null)) return 'Pay not stated';
  let format: Intl.NumberFormat;
  try {
    format = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: pay.currency,
      notation: 'compact',
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    });
  } catch {
    format = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
  }
  const low = pay.min ?? pay.max!;
  const high = pay.max ?? pay.min!;
  const amount = low === high ? format.format(low) : `${format.format(low)}–${format.format(high)}`;
  return `${amount} ${PER[pay.period]}`;
}
