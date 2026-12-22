/** All money is whole paise (integers) until the final division, so totals always add up exactly. */
export type Tax = { taxable: number; cgst: number; sgst: number; igst: number };
export const toPaise = (rupees: number | string) => Math.round(Number(rupees) * 100);
export const toRupees = (paise: number) => paise / 100;

/** Intra-state: half CGST and half SGST (equal). Inter-state: IGST. Rate is the percentage, e.g. 5 or 2.5. */
export function lineTax(bags: number, ratePaise: number, gstRate: number, intraState: boolean): Tax {
  const taxable = bags * ratePaise;
  const r = Math.round(gstRate * 100); // percent × 100
  if (intraState) { const half = Math.round((taxable * r) / 20000); return { taxable, cgst: half, sgst: half, igst: 0 }; }
  return { taxable, cgst: 0, sgst: 0, igst: Math.round((taxable * r) / 10000) };
}

export function sumTax(lines: Tax[]) {
  const t = lines.reduce((a, l) => ({ taxable: a.taxable + l.taxable, cgst: a.cgst + l.cgst, sgst: a.sgst + l.sgst, igst: a.igst + l.igst }), { taxable: 0, cgst: 0, sgst: 0, igst: 0 });
  const gross = t.taxable + t.cgst + t.sgst + t.igst;
  const total = Math.round(gross / 100) * 100;
  return { ...t, roundOff: total - gross, total };
}

const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const below100 = (n: number) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ' ' + ones[n % 10] : ''}`);
const below1000 = (n: number) => (n >= 100 ? `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' + below100(n % 100) : ''}` : below100(n));

/** Indian numbering: crore, lakh, thousand. */
export function amountInWords(paise: number): string {
  let rupees = Math.floor(paise / 100); const ps = paise % 100;
  if (rupees === 0 && ps === 0) return 'Zero Rupees Only';
  const parts: string[] = [];
  for (const [div, name] of [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']] as const) {
    const q = Math.floor(rupees / div); rupees %= div;
    if (q) parts.push(`${below1000(q)} ${name}`);
  }
  if (rupees) parts.push(below1000(rupees));
  const r = parts.length ? `${parts.join(' ')} Rupees` : '';
  const p = ps ? `${below100(ps)} Paise` : '';
  return `${[r, p].filter(Boolean).join(' and ')} Only`;
}
