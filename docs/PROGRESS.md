# Progress

## Done
**Part 1: foundation.** NestJS + Prisma + PostgreSQL skeleton, environment validation,
common error format, security headers, health checks, `organizations` and `locations`
tables with database constraints, tests.

**Part 2: login and permissions.** Argon2id passwords, database sessions (8 h idle, 24 h
maximum), lockout after 5 failures, employees, configurable role permissions, append-only
audit log, Owner setup command. Screens connected: login, password, employees,
permissions, audit log.

Rules: only the Owner gives app access, changes roles, resets passwords or edits
permissions. Other screens must add server permission checks as their APIs are built.

Not built yet: password recovery without the Owner, two-factor login, assigning an
employee to an outlet (needs location APIs), editing employee details from the screen.

**Part 3: master data.** Company, warehouses, godowns, outlets, grades, feed types, products
and customers, with screens, duplicate warnings, CSV export and audit entries. Sales
Executives see only their assigned customers; Outlet Managers only their outlet's.

**Part 4: pricing and stock.** Append-only price history (customer, outlet, category) with
date-based lookup. Stock ledger with balances that can never go negative (checked by the
database, safe when two people act at once). Stock receipts and opening stock (finished
goods arrive by receipt: manufacturing and purchases are out of scope), damage and expiry,
physical counts, and transfers with submit, approve, receive and recorded differences.
Approver must differ from creator unless Owner. Outlet Managers are limited to their outlet.

Not built in Part 3: customer Excel import, opening balances and outstanding (need
accounting), visits and follow-ups, territory master, paging for long lists,
rename or deactivate for grades and feed types.

Not yet verified: `npm run db:migrate` (Prisma native engine) and `docker compose`.
The migration SQL itself is applied and tested by the test suite.

## Decisions
- Warehouses, godowns and outlets are one `locations` table with a `type`, so stock and
  accounts reference a single key.
- One central warehouse per organization, enforced by the database.
- Prisma 6 with `engineType = "client"` (pg driver adapter).
- The frontend lives in `web/` and is served by the backend (same origin, so no CORS).
- Product weights are stored in grams so unit conversion is exact.

## Open
- The project brief received ends at section 22, at "Input". The rest is needed.
- `npm audit`: high-severity advisories in Prisma CLI dependencies and others in the
  test tooling. Recheck before deployment.

## Scope change
Purchases and suppliers are excluded for now (owner's decision). Stock enters by receipt.

## Proposed order (remaining)
5. Accounting core: chart of accounts, financial years, journals, ledgers, opening balances
6. Orders, approvals and credit control; dispatch; invoices and GST
7. Customer receipts, sales returns and credit notes, expenses, cash and bank
8. Reports, Excel and PDF export, customer import, visits, targets
9. Hardening, backups, deployment

## Old order (superseded)
4. Visits, follow-ups, territories
5. Accounting core (chart of accounts, financial years, journals)
6. Inventory ledger and transfers
7. Pricing, orders, credit control
8. Dispatch, invoicing, GST
9. Purchases and suppliers
10. Payments, expenses, reports, exports

## Parts 5 and 6 (accounting, orders, dispatch, invoices) — 84 tests pass
- Migrations `20261216000000_accounting`, `20261217000000_orders_invoices` (apply cleanly from scratch with psql in order; `prisma migrate deploy` still not confirmed on the owner's Mac).
- Accounting: financial years (Owner), chart of accounts, vouchers (receipt, payment, expense, contra, journal), reversal, opening balances, customer outstanding with FIFO ageing, trial balance, ledger, day book, P&L, balance sheet. Entries are balanced by a deferred DB trigger and are append-only. Stock receipts, damage and counts post stock value when a cost is known.
- Orders: draft, submit, approve with credit-limit check from the ledger (authorised override logged), return, reject, cancel, rate-change log, approved rates kept.
- Dispatch: partial, vehicle and driver, short delivery returns bags to stock, race-safe against over-dispatch.
- Invoices: CGST/SGST or IGST by place of supply, round-off, amount in words, PDF, cancel by reversal, credit notes with optional restock, GST summary.
- Frontend: order form, order detail with the whole workflow, approvals list, invoices list and view, accounts vouchers, chart, ledgers, reports, credit control. Browser check at 1280 and 390 px: no console errors, balance sheet difference 0.
- Not built: purchases (out of scope), customer receipts screen polish, bank reconciliation, expenses approval, visits, targets, Excel/PDF report export, customer import, password recovery, 2FA, paging.
- Open for the CA: GST rate and HSN for feed (HSN 2309 is often 0%), tax invoice versus bill of supply rule (currently: bill of supply when no tax is charged), COGS method (weighted average).
- After `npm run build`, restart the server (the page security hashes are read at start-up).

## Part 7 (receipts, visits, targets, reports) — 89 tests pass
- Migration `20261218000000_sales_team`: visits, sales_targets.
- Payments: customer receipts (cash or bank, mode, reference) post to the customer's account, so outstanding and ageing update at once.
- Visits and follow-ups (executives see only their own), sales targets with achievement from invoices less credit notes, executive performance, territories (from the executive's territory and customers), customer history, customer payments, customer ageing.
- Reports: owner, sales head, my reports, warehouse, outlet, outlet comparison, each with date range and CSV export. Audit log screen (Owner).
- Not included: Purchases and Supplier payments (planned for a later phase), bank reconciliation, expense approval flow, Excel and PDF export of reports (CSV only), customer import, password recovery, 2FA.
- Test note: suites share one database; each suite that touches the ledger truncates the ledger, invoice and price tables first.

## Part 14 (manual order rates, narration)
- Order lines take the rate typed by the person creating the order. The price list is now only a fallback for API callers that send no rate.
- Orders have an editable narration (anyone who can see the order; every change logged as an order event and audit row).
- Invoices copy the order narration at issue time (new column `invoices.narration`, migration 20261219000000_narration). It can be edited on a live invoice and hidden when printing or opening the PDF (`?narration=0`).
- Part 15: Sales Head can create orders and log visits (migration 20261220000000_sales_head_create).
- Part 16: only Accountant (and Owner) creates customers; sales roles may order for and visit any customer; Accounts Manager edits submitted orders (migration 20261221000000_customer_rules).
- Part 17: new visual design (teal and maize palette, Bricolage Grotesque and Public Sans, new shell, login page), render.yaml, docs/DEPLOY.md, scripts/publish-to-github.sh.
