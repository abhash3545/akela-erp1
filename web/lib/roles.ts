export const roles = [
  'Owner', 'Sales Head', 'Sales Executive', 'Accounts Manager', 'Accountant',
  'Warehouse Manager', 'Outlet Manager', 'Purchase Manager',
] as const;
export type Role = (typeof roles)[number];

type User = { role: Role; isOwner: boolean; permissions: string[] };

const reportGroup: Partial<Record<Role, string>> = {
  'Sales Head': 'sales', 'Sales Executive': 'executive', 'Accounts Manager': 'accounts', Accountant: 'accounts',
  'Warehouse Manager': 'warehouse', 'Outlet Manager': 'outlet', 'Purchase Manager': 'purchase',
};

/** Hides screens for convenience. The server enforces the real permissions. */
export function can(user: User, module: string, tab?: string): boolean {
  if (user.isOwner || module === 'dashboard') return true;
  const has = (action: string) => user.permissions.includes(`${module}.${action}`);
  if (!has('view')) return false;
  if (module === 'orders' && tab === 'new') return has('create');
  if (module === 'orders' && tab === 'approvals') return has('approve');
  if (module === 'team' && (tab === 'executives' || tab === 'territories')) return has('create');
  if (module === 'reports' && tab) return tab === reportGroup[user.role];
  if (module === 'settings' && (tab === 'audit' || tab === 'permissions')) return false;
  return true;
}

export const tiles: Record<Role, string[]> = {
  Owner: ["Today's sales", 'Monthly sales', 'Customer outstanding', 'Overdue', 'Cash balance', 'Bank balance', 'Stock (bags)', 'Orders awaiting approval'],
  'Sales Head': ["Today's orders", 'Monthly sales (t)', 'Target achieved', 'Pending approvals', 'Visits today', 'Follow-ups due'],
  'Sales Executive': ['My orders today', 'Sales this month (bags)', 'Target achieved', 'My customers outstanding', 'Follow-ups due'],
  'Accounts Manager': ['Orders awaiting approval', 'Pending invoices', 'Payments received today', 'Customer outstanding', 'Supplier outstanding', 'Cash and bank'],
  Accountant: ['Receipts today', 'Payments today', 'Cash balance', 'Bank balance', 'Unreconciled entries'],
  'Warehouse Manager': ['Stock (bags)', 'Orders to dispatch', 'Transfers in transit', 'Damaged / expired', 'Low-stock products'],
  'Outlet Manager': ["Today's sales", 'Outlet stock (bags)', 'Outlet cash', 'Outlet bank', 'Expenses this month', 'Outlet outstanding'],
  'Purchase Manager': ['Open purchase orders', 'Goods awaiting receipt', 'Supplier outstanding', 'Purchases this month'],
};
