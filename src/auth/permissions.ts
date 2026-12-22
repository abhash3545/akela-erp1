export const MODULES = [
  'customers', 'visits', 'orders', 'team', 'pricing', 'products', 'inventory', 'dispatch', 'purchases',
  'invoices', 'payments', 'accounts', 'credit', 'outlets', 'reports', 'employees', 'settings',
] as const;
export const ACTIONS = ['view', 'create', 'edit', 'approve', 'delete', 'export'] as const;
export type ModuleName = (typeof MODULES)[number];
export type Action = (typeof ACTIONS)[number];

type Grants = Partial<Record<ModuleName, Action[]>>;
const V: Action[] = ['view'];
const VC: Action[] = ['view', 'create'];
const VCE: Action[] = ['view', 'create', 'edit'];

/** Starting permissions only. The Owner can change them afterwards. */
export const DEFAULT_ROLES: Record<string, Grants> = {
  Owner: {},
  'Sales Head': { products: V, customers: V, visits: VCE, orders: ['view', 'create', 'edit', 'approve'], credit: V, dispatch: V, invoices: V, team: VCE, reports: V },
  'Sales Executive': { products: V, customers: V, visits: VCE, orders: VC, dispatch: V, invoices: V, team: V, reports: V },
  'Accounts Manager': {
    products: V, inventory: V,
    customers: ['view', 'edit'], orders: ['view', 'edit', 'approve'], dispatch: V, pricing: VCE, credit: ['view', 'approve'],
    invoices: ['view', 'create', 'approve'], payments: VC, accounts: ['view', 'create', 'approve', 'export'], reports: ['view', 'export'],
  },
  Accountant: { customers: VCE, payments: VC, accounts: VC, credit: V, reports: ['view', 'export'] },
  'Warehouse Manager': { products: V, orders: V, inventory: ['view','create','edit','approve'], dispatch: VCE, reports: V },
  'Outlet Manager': { products: V, customers: V, orders: VC, dispatch: VCE, invoices: VC, inventory: VCE, accounts: VC, outlets: V, reports: V },
  'Purchase Manager': { products: V, purchases: VCE, inventory: V, reports: V },
};
