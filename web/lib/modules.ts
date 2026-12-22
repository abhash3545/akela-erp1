export type Field = { label: string; type?: string; options?: string[]; restricted?: boolean };
export type Tab = {
  id: string;
  title: string;
  columns?: string[];
  href?: string;
  add?: { label: string; fields: Field[] };
};
export type Module = { title: string; tabs: Tab[] };

const t = (label: string, type = 'text'): Field => ({ label, type });
const n = (label: string): Field => t(label, 'number');
const d = (label: string): Field => t(label, 'date');
const pick = (label: string, ...options: string[]): Field => ({ label, options });
const restrict = (f: Field): Field => ({ ...f, restricted: true });
const tab = (id: string, title: string, columns: string, addLabel?: string, fields?: Field[]): Tab => ({
  id, title, columns: columns.split('|'),
  add: addLabel && fields ? { label: addLabel, fields } : undefined,
});

const grade = pick('Grade', 'Premium', 'Heavy', 'Healthy');
const feed = pick('Feed type', 'Pre-starter', 'Starter', 'Finisher');
const category = pick('Category', 'Dealer', 'Distributor', 'Poultry farmer', 'Retailer / feed shop');
const roleField = pick('Role', 'Owner', 'Sales Head', 'Sales Executive', 'Accounts Manager', 'Accountant', 'Warehouse Manager', 'Outlet Manager', 'Purchase Manager');
const stockLine = [t('Location'), t('Product'), n('Quantity (bags)')];
const noteFields = [t('Invoice no.'), t('Customer'), d('Date'), n('Taxable value (₹)'), t('Reason')];
const voucher = [pick('Voucher type', 'Payment', 'Receipt', 'Journal', 'Contra', 'Expense'), d('Date'), t('Debit ledger'), t('Credit ledger'), n('Amount (₹)'), t('Narration')];

export const modules: Record<string, Module> = {
  customers: { title: 'Customers', tabs: [
    tab('list', 'All customers', 'ID|Business name|Category|Territory|Executive|Mobile|Outstanding|Status', 'Add customer', [
      t('Customer name'), t('Business name'), t('Contact person'), t('Mobile number', 'tel'), t('Email', 'email'), category,
      t('GSTIN'), t('Address'), t('District'), t('State'), t('Territory'), restrict(t('Assigned executive')),
      restrict(n('Credit limit (₹)')), restrict(n('Credit days')), restrict(n('Opening balance (₹)')), t('Notes'),
    ]),
    tab('history', 'Purchase history', 'Date|Customer|Invoice|Bags|Amount'),
    tab('payments', 'Payment history', 'Date|Customer|Receipt|Mode|Amount'),
    tab('ageing', 'Ageing', 'Customer|Not due|1–30|31–60|61–90|Above 90|Total'),
  ] },
  visits: { title: 'Visits & follow-ups', tabs: [
    tab('visits', 'Visits', 'Visit date|Customer|Executive|Purpose|Outcome', 'Record visit', [t('Customer'), d('Visit date'), t('Purpose'), t('Discussion notes'), t('Outcome'), d('Next follow-up')]),
    tab('followups', 'Follow-ups', 'Due date|Customer|Executive|Notes|Status'),
  ] },
  orders: { title: 'Sales orders', tabs: [
    tab('all', 'All orders', 'Order no.|Date|Customer|Executive|Bags|Amount|Status'),
    { id: 'new', title: 'New order', href: '/orders/new' },
    { id: 'approvals', title: 'Approvals', href: '/orders/approvals' },
  ] },
  team: { title: 'Sales team', tabs: [
    tab('executives', 'Executives', 'Employee ID|Name|Territory|Customers|Status'),
    tab('territories', 'Territories', 'Territory|District|State|Executive', 'Add territory', [t('Territory name'), t('District'), t('State'), t('Executive')]),
    tab('targets', 'Targets', 'Executive|Period|Target|Achieved|%', 'Set target', [t('Executive'), t('Month', 'month'), pick('Unit', 'Bags', 'Tonnes'), n('Target')]),
    tab('performance', 'Performance', 'Executive|Daily|Monthly|Annual|Orders|Visits'),
  ] },
  pricing: { title: 'Pricing', tabs: [
    tab('category', 'Category prices', 'Product|Category|Outlet|Rate per bag|Effective from|Effective to', 'Add price', [t('Product'), category, t('Outlet (optional)'), n('Rate per bag (₹)'), d('Effective from'), d('Effective to')]),
    tab('customer', 'Customer prices', 'Customer|Product|Rate per bag|Effective from|Approved by', 'Add customer price', [t('Customer'), t('Product'), n('Rate per bag (₹)'), d('Effective from')]),
    tab('history', 'Rate history', 'Changed on|Product|Old rate|New rate|Changed by|Reason'),
  ] },
  products: { title: 'Products', tabs: [
    tab('products', 'Products', 'SKU|Product|Grade|Feed type|Pack|HSN|GST %|Status', 'Add product', [t('Product name'), t('SKU'), grade, feed, n('Weight per bag (kg)'), t('HSN code'), n('GST rate (%)')]),
    tab('grades', 'Grades', 'Grade|Status', 'Add grade', [t('Grade name')]),
    tab('types', 'Feed types', 'Feed type|Status', 'Add feed type', [t('Feed type name')]),
  ] },
  inventory: { title: 'Inventory', tabs: [
    tab('stock', 'Current stock', 'Location|SKU|Product|Bags|Tonnes|Low-stock level'),
    tab('receipts', 'Receipts', 'Receipt no.|Date|Location|Product|Bags', 'Record receipt', [...stockLine, d('Date')]),
    tab('transfers', 'Transfers', 'Transfer no.|From|To|Sent|Received|Difference|Status', 'New transfer', [t('From'), t('To'), t('Product'), n('Quantity (bags)')]),
    tab('damage', 'Damage & expiry', 'Date|Location|Product|Bags|Type|Reason', 'Record damage', [...stockLine, pick('Type', 'Damaged', 'Expired'), t('Reason')]),
    tab('verification', 'Physical check', 'Date|Location|Product|Book bags|Counted|Difference', 'Record count', [...stockLine, d('Date')]),
    tab('ledger', 'Stock ledger', 'Date|Location|Product|Movement|In|Out|Balance'),
  ] },
  dispatch: { title: 'Dispatch', tabs: [
    tab('dispatches', 'Dispatches', 'Dispatch no.|Order|From|Bags|Vehicle|Driver|Date|Status', 'Plan dispatch', [t('Order no.'), t('Warehouse / outlet'), n('Quantity (bags)'), t('Vehicle number'), t('Driver name'), t('Driver mobile', 'tel'), d('Dispatch date')]),
  ] },
  purchases: { title: 'Purchases', tabs: [
    tab('suppliers', 'Suppliers', 'Name|Category|Contact|GSTIN|Outstanding|Status', 'Add supplier', [t('Supplier name'), t('Category'), t('Contact person'), t('Mobile number', 'tel'), t('GSTIN'), t('Address'), n('Opening balance (₹)')]),
    tab('orders', 'Purchase orders', 'PO no.|Date|Supplier|Amount|Approval|Status', 'New purchase order', [t('Supplier'), d('Date'), t('Product'), n('Quantity (bags)'), n('Rate (₹)')]),
    tab('grn', 'Goods received', 'GRN no.|PO|Date|Location|Bags', 'Record GRN', [t('PO no.'), t('Location'), n('Quantity received'), d('Date')]),
    tab('invoices', 'Purchase invoices', 'Invoice no.|Supplier|Date|Taxable|GST|Total|Status', 'Enter invoice', [t('Supplier invoice no.'), t('GRN no.'), d('Date'), n('Taxable value (₹)'), n('GST (₹)')]),
    tab('returns', 'Returns', 'Return no.|Supplier|Date|Bags|Amount', 'New return', [t('Invoice no.'), t('Product'), n('Quantity (bags)'), t('Reason')]),
  ] },
  invoices: { title: 'Invoices & GST', tabs: [
    tab('sales', 'Sales invoices', 'Invoice no.|Date|Customer|Taxable|GST|Total|Status'),
    tab('credit', 'Credit notes', 'Note no.|Invoice|Customer|Amount|Reason', 'New credit note', noteFields),
  ] },
  payments: { title: 'Payments', tabs: [
    tab('receipts', 'Customer receipts', 'Receipt no.|Date|Customer|Mode|Amount', 'Record receipt', [t('Customer'), d('Date'), pick('Mode', 'Cash', 'Bank transfer', 'UPI', 'Cheque'), t('Into account'), n('Amount (₹)'), t('Reference')]),
    tab('supplier', 'Supplier payments', 'Voucher|Date|Supplier|Mode|Amount', 'Record payment', [t('Supplier'), d('Date'), pick('Mode', 'Cash', 'Bank transfer', 'UPI', 'Cheque'), t('From account'), n('Amount (₹)'), t('Reference')]),
  ] },
  accounts: { title: 'Accounts', tabs: [
    tab('vouchers', 'Vouchers', 'Voucher no.|Date|Type|Ledger|Debit|Credit|Status', 'New voucher', voucher),
    tab('chart', 'Chart of accounts', 'Code|Account|Group|Type|Opening balance', 'Add account', [t('Account name'), t('Group'), pick('Type', 'Asset', 'Liability', 'Equity', 'Income', 'Expense'), n('Opening balance (₹)')]),
    tab('ledger', 'General ledger', 'Date|Account|Voucher|Debit|Credit|Balance'),
    tab('cash', 'Cash book', 'Date|Particulars|Receipt|Payment|Balance'),
    tab('bank', 'Bank book', 'Date|Bank|Particulars|Receipt|Payment|Balance'),
    tab('years', 'Financial years', 'Year|From|To|Status', 'Add financial year', [t('Name'), d('From'), d('To')]),
  ] },
  credit: { title: 'Credit control', tabs: [
    tab('outstanding', 'Outstanding', 'Customer|Credit limit|Credit days|Outstanding|Overdue|Available'),
  ] },
  outlets: { title: 'Outlets', tabs: [
    tab('list', 'Outlets', 'Code|Outlet|Manager|District|Status', 'Add outlet', [t('Outlet name'), t('Code'), t('Manager'), t('Address'), t('District'), t('State'), t('GSTIN')]),
    tab('compare', 'Comparison', 'Outlet|Sales|Stock|Cash|Bank|Expenses|Outstanding|Profit'),
  ] },
  reports: { title: 'Reports', tabs: [
    tab('owner', 'Owner', 'Report'), tab('sales', 'Sales Head', 'Report'), tab('executive', 'My reports', 'Report'),
    tab('accounts', 'Accounts', 'Report'), tab('warehouse', 'Warehouse', 'Report'), tab('outlet', 'Outlet', 'Report'), tab('purchase', 'Purchase', 'Report'),
  ] },
  employees: { title: 'Employees', tabs: [
    tab('list', 'Employees', 'Employee ID|Name|Department|Designation|Role|Outlet|Status', 'Add employee', [t('Name'), t('Employee ID'), t('Mobile number', 'tel'), t('Email', 'email'), t('Department'), t('Designation'), t('Outlet'), t('Territory'), roleField, d('Joining date'), pick('Employment status', 'Active', 'On leave', 'Left')]),
  ] },
  settings: { title: 'Settings', tabs: [
    tab('company', 'Company', 'Company|GSTIN|State|Address', 'Edit company', [t('Company name'), t('GSTIN'), t('Address'), t('State')]),
    tab('locations', 'Warehouses & godowns', 'Code|Name|Type|District|Status', 'Add location', [t('Name'), t('Code'), pick('Type', 'Central warehouse', 'Godown'), t('Address'), t('State')]),
    { id: 'permissions', title: 'Permissions', href: '/settings/permissions' },
    tab('audit', 'Audit log', 'Date and time|User|Action|Record|Old value|New value'),
  ] },
};

export const reportNames: Record<string, string[]> = {
  owner: ['Total sales', 'Daily sales', 'Monthly sales', 'Annual sales', 'Customer outstanding', 'Overdue outstanding', 'Warehouse stock', 'Outlet stock', 'Cash balance', 'Bank balance', 'Total expenses', 'Profit and loss', 'Executive performance', 'Top customers', 'Top-selling products', 'Outlet comparison'],
  sales: ['Executive-wise sales', 'Area-wise sales', 'Target vs achievement', 'Orders created', 'Pending approvals', 'Customer visits', 'Follow-ups'],
  executive: ['Assigned customers', 'Customer outstanding', 'Purchase history', 'Daily orders', 'Sales achieved', 'Target achievement', 'Visit report'],
  accounts: ['Trial balance', 'Profit and loss', 'Balance sheet', 'Day book', 'GST summary'],
  warehouse: ['Current stock', 'Stock received', 'Stock transferred', 'Dispatch', 'Damaged stock', 'Expired stock', 'Verification differences', 'Low stock'],
  outlet: ['Outlet sales', 'Outlet stock', 'Outlet expenses', 'Outlet outstanding', 'Outlet profit and loss'],
  purchase: ['Purchase report', 'Supplier outstanding', 'Purchase returns'],
};
