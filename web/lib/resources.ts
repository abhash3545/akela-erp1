import { api } from './api';
import { today } from './format';
import type { Me } from '@/components/AuthContext';

export type Option = { value: string; label: string };
export type Row = Record<string, unknown> & { id: string };
export type FormField = {
  name: string;
  label: string;
  type?: string;
  required?: boolean;
  options?: Option[] | (() => Promise<Option[]>);
  initial?: string;
  createOnly?: boolean;
  editOnly?: boolean;
  show?: (me: Me) => boolean;
};
export type Resource = {
  path: string;
  /** Table columns as [heading, row key]. */
  columns: [string, string][];
  fields: FormField[];
  addLabel: string;
  canCreate: (me: Me) => boolean;
  canEdit?: (me: Me) => boolean;
  preset?: Record<string, string>;
  rows?: (row: Row) => boolean;
  filters?: string[];
  exportName?: string;
  link?: (row: Row) => string | null;
  rowAction?: { label: string; permission: string; path: (row: Row) => string; show: (row: Row) => boolean };
};

const opts = (...pairs: [string, string][]): Option[] => pairs.map(([value, label]) => ({ value, label }));
const named = (path: string) => () =>
  api<{ id: string; name: string }[]>(path).then((r) => r.map((x) => ({ value: x.id, label: x.name })));
const labelled = (path: string, label: (r: Record<string, string>) => string) => () =>
  api<(Record<string, string> & { id: string })[]>(path).then((rows) => rows.map((r) => ({ value: r.id, label: label(r) })));
const accountOptions = (keep: (a: Record<string, string>) => boolean) => () =>
  api<(Record<string, string> & { id: string })[]>('/accounting/accounts').then((rows) => rows.filter(keep).map((a) => ({ value: a.id, label: `${a.code} ${a.name}` })));
const has = (p: string) => (me: Me) => me.isOwner || me.permissions.includes(p);
const owner = (me: Me) => me.isOwner;
const assigns = (me: Me) => me.isOwner || !['Sales Executive', 'Outlet Manager'].includes(me.role);
const active: FormField = { name: 'isActive', label: 'Status', editOnly: true, options: opts(['true', 'Active'], ['false', 'Inactive']) };
const req = (name: string, label: string, extra: Partial<FormField> = {}): FormField => ({ name, label, required: true, ...extra });
const opt = (name: string, label: string, extra: Partial<FormField> = {}): FormField => ({ name, label, ...extra });

export const categories = opts(['DEALER', 'Dealer'], ['DISTRIBUTOR', 'Distributor'], ['FARMER', 'Poultry farmer'], ['RETAILER', 'Retailer / feed shop']);

const place: FormField[] = [
  req('name', 'Name'), req('address', 'Address'), opt('district', 'District'),
  req('stateCode', 'GST state code (e.g. 09)'), opt('gstin', 'GSTIN'),
];
const placeColumns: [string, string][] = [['Code', 'code'], ['Name', 'name'], ['Type', 'type'], ['District', 'district'], ['Status', 'isActive']];

export const resources: Record<string, Resource> = {
  'customers/list': {
    path: '/customers', addLabel: 'Add customer', exportName: 'customers', link: (r) => `/customers/statement/?id=${r.id}`, filters: ['category', 'territory'],
    canCreate: has('customers.create'), canEdit: has('customers.edit'),
    columns: [['ID', 'code'], ['Business name', 'businessName'], ['Category', 'category'], ['Executive', 'executive'], ['Credit limit', 'creditLimit'], ['Outstanding', 'outstanding'], ['Mobile', 'mobile'], ['District', 'district'], ['Territory', 'territory'], ['Status', 'isActive']],
    fields: [
      req('name', 'Customer name'), req('businessName', 'Business name'), opt('contactPerson', 'Contact person'),
      req('mobile', 'Mobile number', { type: 'tel' }), opt('email', 'Email', { type: 'email' }),
      req('category', 'Category', { options: categories }), opt('gstin', 'GSTIN'), req('address', 'Address'),
      req('district', 'District'), req('stateCode', 'GST state code (e.g. 09)', { initial: '09' }), opt('territory', 'Territory'),
      opt('assignedExecutiveId', 'Assigned executive', { options: named('/customers/executives'), show: assigns }),
      opt('locationId', 'Outlet', { options: named('/locations'), show: assigns }),
      opt('creditLimit', 'Credit limit (₹)', { type: 'number', show: has('credit.approve') }),
      opt('creditDays', 'Credit days', { type: 'number', show: has('credit.approve') }),
      opt('notes', 'Notes'), active,
    ],
  },
  'products/products': {
    path: '/products', addLabel: 'Add product', canCreate: has('products.create'), canEdit: has('products.edit'),
    columns: [['SKU', 'sku'], ['Product', 'name'], ['Grade', 'grade'], ['Feed type', 'feedType'], ['Kg per bag', 'weightPerBagKg'], ['HSN', 'hsnCode'], ['GST %', 'gstRate'], ['Status', 'isActive']],
    fields: [
      req('name', 'Product name'), req('sku', 'SKU', { createOnly: true }),
      req('gradeId', 'Grade', { options: named('/grades') }), req('feedTypeId', 'Feed type', { options: named('/feed-types') }),
      req('weightPerBagKg', 'Weight per bag (kg)', { type: 'number', initial: '50' }), req('hsnCode', 'HSN code'),
      req('gstRate', 'GST rate % (confirm with your CA)', { type: 'number' }), active,
    ],
  },
  'products/grades': { path: '/grades', addLabel: 'Add grade', canCreate: has('products.create'), columns: [['Grade', 'name']], fields: [req('name', 'Grade name')] },
  'products/types': { path: '/feed-types', addLabel: 'Add feed type', canCreate: has('products.create'), columns: [['Feed type', 'name']], fields: [req('name', 'Feed type name')] },
  'settings/locations': {
    path: '/locations', addLabel: 'Add warehouse or godown', canCreate: owner, canEdit: owner, columns: placeColumns,
    rows: (r) => r.type !== 'OUTLET',
    fields: [req('code', 'Code', { createOnly: true }), req('type', 'Type', { createOnly: true, options: opts(['CENTRAL_WAREHOUSE', 'Central warehouse'], ['GODOWN', 'Godown']) }), ...place, active],
  },
  'outlets/list': {
    path: '/locations', addLabel: 'Add outlet', canCreate: owner, canEdit: owner, columns: placeColumns,
    rows: (r) => r.type === 'OUTLET', preset: { type: 'OUTLET' },
    fields: [req('code', 'Code', { createOnly: true }), ...place, active],
  },

  'pricing/category': {
    path: '/prices', addLabel: 'Set category price', canCreate: has('pricing.create'), rows: (r) => !r.customerId,
    columns: [['Product', 'product'], ['Category', 'category'], ['Outlet', 'outlet'], ['Rate per bag', 'rate'], ['Effective from', 'effectiveFrom'], ['Set by', 'changedBy']],
    fields: [
      req('productId', 'Product', { options: labelled('/products', (r) => `${r.sku} ${r.name}`) }),
      req('category', 'Customer category', { options: categories }),
      opt('locationId', 'Outlet (only if different)', { options: named('/locations') }),
      req('rate', 'Rate per bag (₹)', { type: 'number' }), req('effectiveFrom', 'Effective from', { type: 'date' }), opt('reason', 'Reason'),
    ],
  },
  'pricing/customer': {
    path: '/prices', addLabel: 'Set customer price', canCreate: has('pricing.create'), rows: (r) => !!r.customerId,
    columns: [['Customer', 'customer'], ['Product', 'product'], ['Rate per bag', 'rate'], ['Effective from', 'effectiveFrom'], ['Set by', 'changedBy']],
    fields: [
      req('customerId', 'Customer', { options: labelled('/customers', (r) => `${r.code} ${r.businessName}`) }),
      req('productId', 'Product', { options: labelled('/products', (r) => `${r.sku} ${r.name}`) }),
      req('rate', 'Rate per bag (₹)', { type: 'number' }), req('effectiveFrom', 'Effective from', { type: 'date' }), opt('reason', 'Reason'),
    ],
  },
  'pricing/history': {
    path: '/prices', addLabel: '', canCreate: () => false, fields: [],
    columns: [['Changed on', 'changedOn'], ['Product', 'product'], ['Category', 'category'], ['Customer', 'customer'], ['Outlet', 'outlet'], ['Rate per bag', 'rate'], ['Effective from', 'effectiveFrom'], ['Set by', 'changedBy'], ['Reason', 'reason']],
  },
  'inventory/stock': {
    path: '/stock/balances', addLabel: '', canCreate: () => false, fields: [], filters: ['location'], exportName: 'stock',
    columns: [['Location', 'location'], ['SKU', 'sku'], ['Product', 'product'], ['Bags', 'bags'], ['Tonnes', 'tonnes']],
  },
  'inventory/receipts': {
    path: '/stock/documents', addLabel: 'Record stock receipt', canCreate: has('inventory.create'), rows: (r) => r.type === 'RECEIPT' || r.type === 'OPENING',
    columns: [['No.', 'number'], ['Date', 'date'], ['Type', 'type'], ['Location', 'location'], ['SKU', 'sku'], ['Bags', 'bags'], ['Cost per bag', 'unitCost'], ['Reference', 'reference'], ['By', 'by']],
    fields: [
      req('type', 'Type', { options: opts(['RECEIPT', 'Stock receipt'], ['OPENING', 'Opening stock (needs approval rights)']) }),
      req('locationId', 'Location', { options: named('/locations') }),
      req('productId', 'Product', { options: labelled('/products', (r) => `${r.sku} ${r.name}`) }),
      req('bags', 'Bags (50 kg each)', { type: 'number' }), opt('unitCost', 'Cost per bag (₹)', { type: 'number' }),
      req('docDate', 'Date', { type: 'date' }), opt('reference', 'Reference'), opt('note', 'Note'),
    ],
  },
  'inventory/damage': {
    path: '/stock/documents', addLabel: 'Record damage or expiry', canCreate: has('inventory.create'), rows: (r) => r.type === 'DAMAGE' || r.type === 'EXPIRY',
    columns: [['No.', 'number'], ['Date', 'date'], ['Type', 'type'], ['Location', 'location'], ['SKU', 'sku'], ['Bags', 'bags'], ['Reason', 'note'], ['By', 'by']],
    fields: [
      req('type', 'Type', { options: opts(['DAMAGE', 'Damaged'], ['EXPIRY', 'Expired']) }),
      req('locationId', 'Location', { options: named('/locations') }),
      req('productId', 'Product', { options: labelled('/products', (r) => `${r.sku} ${r.name}`) }),
      req('bags', 'Bags', { type: 'number' }), req('docDate', 'Date', { type: 'date' }), req('note', 'Reason'),
    ],
  },
  'inventory/verification': {
    path: '/stock/documents', addLabel: 'Record physical count', canCreate: has('inventory.create'), rows: (r) => r.type === 'COUNT', preset: { type: 'COUNT' },
    columns: [['No.', 'number'], ['Date', 'date'], ['Location', 'location'], ['SKU', 'sku'], ['Book bags', 'bookBags'], ['Counted', 'bags'], ['Difference', 'difference'], ['Reason', 'note'], ['By', 'by']],
    fields: [
      req('locationId', 'Location', { options: named('/locations') }),
      req('productId', 'Product', { options: labelled('/products', (r) => `${r.sku} ${r.name}`) }),
      req('bags', 'Bags counted', { type: 'number' }), req('docDate', 'Date', { type: 'date' }), req('note', 'Note (reason for any difference)'),
    ],
  },
  'inventory/ledger': {
    path: '/stock/ledger', addLabel: '', canCreate: () => false, fields: [], filters: ['location', 'type'], exportName: 'stock-ledger',
    columns: [['Date', 'date'], ['Location', 'location'], ['SKU', 'sku'], ['Movement', 'type'], ['In', 'bagsIn'], ['Out', 'bagsOut'], ['Reference', 'reference'], ['Note', 'note']],
  },

  'orders/all': {
    path: '/orders', addLabel: '', canCreate: () => false, fields: [], filters: ['status'], exportName: 'orders', link: (r) => `/orders/view/?id=${r.id}`,
    columns: [['Order no.', 'number'], ['Date', 'date'], ['Customer', 'customer'], ['Dispatch from', 'location'], ['Bags', 'bags'], ['Amount', 'amount'], ['Created by', 'by'], ['Status', 'status']],
  },
  'dispatch/dispatches': {
    path: '/dispatches', addLabel: '', canCreate: () => false, fields: [], filters: ['status'], exportName: 'dispatches',
    columns: [['Dispatch no.', 'number'], ['Order', 'order'], ['Customer', 'customer'], ['From', 'from'], ['Bags', 'bags'], ['Vehicle', 'vehicleNo'], ['Driver', 'driver'], ['Date', 'date'], ['Status', 'status'], ['Invoice', 'invoice']],
  },
  'invoices/sales': {
    path: '/invoices', addLabel: '', canCreate: () => false, fields: [], filters: ['status'], exportName: 'invoices', link: (r) => `/invoices/view/?id=${r.id}`,
    columns: [['Invoice no.', 'number'], ['Date', 'date'], ['Customer', 'customer'], ['Order', 'order'], ['Taxable', 'taxable'], ['GST', 'tax'], ['Total', 'total'], ['Type', 'docType'], ['Status', 'status']],
  },
  'invoices/credit': {
    path: '/invoices/credit-notes', addLabel: '', canCreate: () => false, fields: [], exportName: 'credit-notes',
    columns: [['Note no.', 'number'], ['Date', 'date'], ['Invoice', 'invoice'], ['Customer', 'customer'], ['Reason', 'reason'], ['Goods returned', 'restock'], ['Amount', 'total']],
  },
  'credit/outstanding': {
    path: '/accounting/outstanding', addLabel: '', canCreate: () => false, fields: [], exportName: 'outstanding',
    columns: [['Customer', 'customer'], ['Credit limit', 'creditLimit'], ['Credit days', 'creditDays'], ['Outstanding', 'outstanding'], ['Overdue', 'overdue'], ['Available', 'available'], ['Not due', 'current'], ['1–30', 'd1_30'], ['31–60', 'd31_60'], ['61–90', 'd61_90'], ['Above 90', 'd90p']],
  },
  'accounts/vouchers': {
    path: '/accounting/vouchers', addLabel: 'New voucher', canCreate: has('accounts.create'), exportName: 'vouchers',
    columns: [['Voucher no.', 'number'], ['Date', 'date'], ['Type', 'type'], ['Accounts', 'accounts'], ['Amount', 'amount'], ['Narration', 'narration'], ['Status', 'status'], ['By', 'by']],
    fields: [
      req('type', 'Type', { options: opts(['RECEIPT', 'Receipt (money in)'], ['PAYMENT', 'Payment (money out)'], ['EXPENSE', 'Expense'], ['CONTRA', 'Contra (cash and bank transfer)']) }),
      req('date', 'Date', { type: 'date', initial: today() }),
      req('amount', 'Amount (₹)', { type: 'number' }),
      req('cashBankId', 'Cash or bank account (for contra: the account money leaves)', { options: accountOptions((a) => a.cashBank !== '') }),
      req('accountId', 'Other account (for contra: the account money goes into)', { options: accountOptions(() => true) }),
      opt('customerId', 'Customer (only when the other account is Customers)', { options: labelled('/customers', (r) => `${r.code} ${r.businessName}`) }),
      req('narration', 'Narration'),
    ],
  },
  'accounts/chart': {
    path: '/accounting/accounts', addLabel: 'Add account', canCreate: has('accounts.approve'), exportName: 'chart-of-accounts',
    columns: [['Code', 'code'], ['Account', 'name'], ['Group', 'group'], ['Type', 'type'], ['Cash / bank', 'cashBank'], ['Status', 'status']],
    fields: [req('code', 'Code (digits)'), req('name', 'Account name'), req('groupId', 'Group', { options: labelled('/accounting/account-groups', (r) => `${r.code} ${r.name}`) })],
  },
  'accounts/years': {
    path: '/accounting/years', addLabel: 'Add financial year', canCreate: owner,
    columns: [['Year', 'label'], ['From', 'from'], ['To', 'to'], ['Status', 'status']],
    fields: [req('label', 'Name (e.g. 2027-28)'), req('startDate', 'From', { type: 'date' }), req('endDate', 'To', { type: 'date' })],
  },

  'settings/audit': {
    path: '/audit', addLabel: '', canCreate: () => false, fields: [], exportName: 'audit-log',
    columns: [['When', 'at'], ['Who', 'user'], ['Action', 'action'], ['Record', 'record']],
  },
  'payments/receipts': {
    path: '/payments/receipts', addLabel: 'Record receipt', canCreate: has('payments.create'), exportName: 'receipts',
    columns: [['Receipt no.', 'number'], ['Date', 'date'], ['Customer', 'customer'], ['Mode', 'mode'], ['Amount', 'amount'], ['Narration', 'narration']],
    fields: [
      req('customerId', 'Customer', { options: labelled('/customers', (r) => `${r.code} ${r.businessName}`) }),
      req('date', 'Date', { type: 'date', initial: today() }),
      req('amount', 'Amount (₹)', { type: 'number' }),
      req('mode', 'Mode', { options: opts(['Cash', 'Cash'], ['Bank transfer', 'Bank transfer'], ['UPI', 'UPI'], ['Cheque', 'Cheque']) }),
      req('cashBankId', 'Money goes into (cash mode needs the cash account)', { options: accountOptions((a) => a.cashBank !== '') }),
      opt('reference', 'Reference (UTR, cheque no.)'),
    ],
  },
  'visits/visits': {
    path: '/visits', addLabel: 'Record visit', canCreate: has('visits.create'), exportName: 'visits',
    columns: [['Visit date', 'date'], ['Customer', 'customer'], ['Executive', 'executive'], ['Purpose', 'purpose'], ['Outcome', 'outcome'], ['Next follow-up', 'nextFollowUp']],
    fields: [
      req('customerId', 'Customer', { options: labelled('/customers', (r) => `${r.code} ${r.businessName}`) }), req('visitDate', 'Visit date', { type: 'date' }),
      req('purpose', 'Purpose'), opt('notes', 'Discussion notes'), opt('outcome', 'Outcome'), opt('nextFollowUp', 'Next follow-up', { type: 'date' }),
    ],
  },
  'visits/followups': {
    path: '/visits/followups', addLabel: '', canCreate: () => false, fields: [], exportName: 'follow-ups', filters: ['status'],
    columns: [['Due', 'due'], ['Customer', 'customer'], ['Mobile', 'mobile'], ['Executive', 'executive'], ['Purpose', 'purpose'], ['Notes', 'notes'], ['Status', 'status']],
    rowAction: { label: 'Mark done', permission: 'visits.edit', path: (r) => `/visits/${r.id}/done`, show: () => true },
  },
  'team/executives': {
    path: '/team/executives', addLabel: '', canCreate: () => false, fields: [], exportName: 'executives',
    columns: [['Employee ID', 'code'], ['Name', 'name'], ['Mobile', 'mobile'], ['Territory', 'territory'], ['Customers', 'customers'], ['Status', 'status']],
  },
  'team/territories': {
    path: '/team/territories', addLabel: '', canCreate: () => false, fields: [], exportName: 'territories',
    columns: [['Territory', 'territory'], ['District', 'district'], ['State code', 'state'], ['Executive', 'executive'], ['Customers', 'customers']],
  },
  'team/targets': {
    path: '/team/targets', addLabel: 'Set target', canCreate: has('team.create'), exportName: 'targets',
    columns: [['Executive', 'executive'], ['Month', 'month'], ['Target (bags)', 'target'], ['Achieved (bags)', 'achieved'], ['%', 'percent']],
    fields: [req('employeeId', 'Executive', { options: labelled('/team/executives', (r) => `${r.code} ${r.name}`) }), req('month', 'Month (YYYY-MM)', { type: 'month' }), req('bags', 'Target (bags)', { type: 'number' })],
  },
  'team/performance': {
    path: '/team/performance', addLabel: '', canCreate: () => false, fields: [], exportName: 'performance',
    columns: [['Executive', 'executive'], ['Bags this month', 'monthBags'], ['Sales this month', 'monthSales'], ['Target', 'target'], ['%', 'percent'], ['Sales this year', 'yearSales'], ['Orders this month', 'orders'], ['Visits this month', 'visits']],
  },
  'customers/history': {
    path: '/reports/customers/history', addLabel: '', canCreate: () => false, fields: [], exportName: 'customer-history',
    columns: [['Customer', 'customer'], ['Orders', 'orders'], ['Last order', 'lastOrder'], ['Total invoiced', 'invoiced'], ['Last visit', 'lastVisit'], ['Outstanding', 'outstanding']],
  },
  'customers/payments': {
    path: '/reports/customers/payments', addLabel: '', canCreate: () => false, fields: [], exportName: 'customer-payments',
    columns: [['Date', 'date'], ['Receipt', 'voucher'], ['Customer', 'customer'], ['Mode', 'mode'], ['Amount', 'amount']],
  },
  'customers/ageing': {
    path: '/reports/customers/ageing', addLabel: '', canCreate: () => false, fields: [], exportName: 'ageing', link: (r) => `/customers/statement/?id=${r.id}`,
    columns: [['Customer', 'customer'], ['Outstanding', 'outstanding'], ['Not due', 'current'], ['1–30 days', 'd1_30'], ['31–60 days', 'd31_60'], ['61–90 days', 'd61_90'], ['Above 90', 'd90p']],
  },
  'outlets/compare': {
    path: '/reports/outlets/compare', addLabel: '', canCreate: () => false, fields: [], exportName: 'outlet-comparison',
    columns: [['Outlet', 'outlet'], ['Bags sold', 'bags'], ['Sales (before GST)', 'sales'], ['Collections', 'collections'], ['Expenses', 'expenses'], ['Cost of goods', 'cogs'], ['Estimated profit', 'profit'], ['Stock (bags)', 'stock'], ['Customers owe', 'outstanding']],
  },
};
