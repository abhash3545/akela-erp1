import Link from 'next/link';
import { Table } from '@/components/Table';

const blank = (labels: string[]) => labels.map((l) => <p key={l} className="text-sm">{l}: <span className="text-stone-400">—</span></p>);

export default function InvoiceLayout() {
  return (
    <div className="space-y-4">
      <Link href="/invoices" className="text-sm text-emerald-800 print:hidden">← Invoices</Link>
      <div className="card space-y-4">
        <p className="text-center font-semibold text-red-700">LAYOUT PREVIEW — NOT A TAX INVOICE</p>
        <div><h1 className="text-xl font-semibold">Akela Poultry Private Limited</h1>{blank(['Address', 'GSTIN'])}</div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>{blank(['Invoice number', 'Invoice date', 'Place of supply'])}</div>
          <div>{blank(['Customer', 'Customer GSTIN', 'Customer address'])}</div>
        </div>
        <Table columns={['Product', 'HSN', 'Qty', 'Unit', 'Rate', 'Taxable value']} rows={[]} />
        <div>{blank(['Taxable value', 'CGST', 'SGST', 'IGST', 'Total tax', 'Invoice total', 'Amount in words'])}</div>
      </div>
    </div>
  );
}
