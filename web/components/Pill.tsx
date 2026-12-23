import { statusText } from '@/lib/format';

const GOOD = ['ACTIVE', 'Active', 'APPROVED', 'COMPLETED', 'ISSUED', 'DISPATCHED', 'INVOICED', 'POSTED', 'Verified', 'Done', 'OPEN', 'Open'];
const BAD = ['CANCELLED', 'REJECTED', 'Overdue', 'Inactive', 'LEFT', 'Cancelled', 'Reversed', 'REVERSED'];
const WARN = ['SUBMITTED', 'UNDER_REVIEW', 'RETURNED', 'PARTIALLY_DISPATCHED', 'ASSIGNED', 'Due today'];

/** A status shown as a coloured pill so a long list can be scanned at a glance. */
export function Pill({ value, label }: { value: string; label?: string }) {
  const tone = GOOD.includes(value) ? 'pill-good' : BAD.includes(value) ? 'pill-bad' : WARN.includes(value) ? 'pill-warn' : 'pill-quiet';
  return <span className={`pill ${tone}`}>{label ?? statusText(value)}</span>;
}
