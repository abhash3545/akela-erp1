import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Client } = require('pg');
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { hashPassword } from '../src/auth/password';
import { PrismaService } from '../src/prisma/prisma.service';
import { resetRoles } from './reset-roles';

describe('accounting', () => {
  let app: INestApplication; let prisma: PrismaService; let orgId: string;
  let out1: string, cust: string, cust2: string;
  const acct: Record<string, string> = {};
  const cookies: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const get = (url: string, who: string) => http().get(`/api/v1${url}`).set('Cookie', cookies[who]);
  const post = (url: string, who: string) => http().post(`/api/v1${url}`).set('X-Requested-With', 'akela').set('Cookie', cookies[who]);
  const D = (offset: number) => new Date(Date.now() + 5.5 * 3600_000 - offset * 86400000).toISOString().slice(0, 10);
  const person = async (key: string, roleName: string, mobile: string, locationId?: string) => {
    const role = await prisma.role.findUniqueOrThrow({ where: { name: roleName } });
    await prisma.employee.create({ data: { organizationId: orgId, code: key, name: key, mobile, locationId, user: { create: { roleId: role.id, passwordHash: await hashPassword('password-for-tests'), mustChangePassword: false } } } });
    const res = await http().post('/api/v1/auth/login').set('X-Requested-With', 'akela').send({ identifier: mobile, password: 'password-for-tests' }).expect(204);
    cookies[key] = String(res.headers['set-cookie'][0]).split(';')[0];
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication(); configureApp(app); await app.init();
    prisma = app.get(PrismaService);
    await resetRoles(prisma);
    // The ledger is shared by every suite. TRUNCATE bypasses the append-only row triggers, which is fine for a test database.
    await prisma.$executeRawUnsafe('TRUNCATE journal_lines, journal_entries, number_series, financial_years, invoices, invoice_lines, credit_notes, credit_note_lines, price_rules RESTART IDENTITY CASCADE');
    orgId = (await prisma.organization.create({ data: { code: 'ACC', name: 'Acc', stateCode: '09', address: 'x' } })).id;
    out1 = (await prisma.location.create({ data: { organizationId: orgId, code: 'AO1', name: 'AO1', type: 'OUTLET', stateCode: '09', address: 'x' } })).id;
    const c = (n: number) => prisma.customer.create({ data: { organizationId: orgId, name: `AC${n}`, businessName: `B${n}`, mobile: `98100000${n}0`, category: 'DEALER', address: 'x', district: 'x', stateCode: '09', creditLimit: 100000, creditDays: 30 } }).then((x) => x.id);
    [cust, cust2] = [await c(1), await c(2)];
    for (const a of await prisma.account.findMany({ where: { systemKey: { not: null } } })) acct[a.systemKey!] = a.id;
    acct.SALARY = (await prisma.account.findUniqueOrThrow({ where: { code: '6100' } })).id;
    await person('owner', 'Owner', '9810000001'); await person('acc', 'Accounts Manager', '9810000002');
    await person('se', 'Sales Executive', '9810000003'); await person('om', 'Outlet Manager', '9810000004', out1);
    await person('accountant', 'Accountant', '9810000005');
  });
  afterAll(async () => { await app.close(); }, 30000);

  it('refuses to post when no financial year exists', async () => {
    await post('/accounting/vouchers', 'acc').send({ type: 'RECEIPT', date: D(1), narration: 'x', amount: 100, cashBankId: acct.CASH, accountId: acct.CAPITAL }).expect(400);
  });

  it('lets only the owner create and close years, and refuses overlaps', async () => {
    const y = { label: '2026-27', startDate: '2026-04-01', endDate: '2027-03-31' };
    await post('/accounting/years', 'acc').send(y).expect(403);
    await post('/accounting/years', 'owner').send(y).expect(201);
    await post('/accounting/years', 'owner').send({ ...y, label: 'dup' }).expect(400);
  });

  it('posts a receipt and numbers vouchers without gaps', async () => {
    const a = await post('/accounting/vouchers', 'acc').send({ type: 'RECEIPT', date: D(5), narration: 'Capital', amount: 500000, cashBankId: acct.BANK, accountId: acct.CAPITAL }).expect(201);
    const b = await post('/accounting/vouchers', 'acc').send({ type: 'RECEIPT', date: D(5), narration: 'More', amount: 100, cashBankId: acct.CASH, accountId: acct.CAPITAL }).expect(201);
    expect(a.body.number).toBe('RV/2026-27/00001'); expect(b.body.number).toBe('RV/2026-27/00002');
  });

  it('keeps numbering gapless when a voucher fails', async () => {
    await post('/accounting/vouchers', 'acc').send({ type: 'RECEIPT', date: D(5), narration: 'bad', amount: 10, cashBankId: acct.CASH, accountId: acct.CASH }).expect(400);
    const r = await post('/accounting/vouchers', 'acc').send({ type: 'PAYMENT', date: D(4), narration: 'Rent', amount: 20000, cashBankId: acct.BANK, accountId: (await prisma.account.findUniqueOrThrow({ where: { code: '6200' } })).id }).expect(201);
    expect(r.body.number).toBe('PV/2026-27/00001');
    const r2 = await post('/accounting/vouchers', 'acc').send({ type: 'RECEIPT', date: D(4), narration: 'cc', amount: 1, cashBankId: acct.CASH, accountId: acct.CAPITAL }).expect(201);
    expect(r2.body.number).toBe('RV/2026-27/00003');
  });

  it('rejects unbalanced, one-line and future entries, and journal by non-approvers', async () => {
    const j = (lines: unknown[], who = 'owner', date = D(1)) => post('/accounting/vouchers', who).send({ type: 'JOURNAL', date, narration: 'adj', lines });
    await j([{ accountId: acct.CASH, debit: 100 }, { accountId: acct.CAPITAL, credit: 99 }]).expect(400);
    await j([{ accountId: acct.CASH, debit: 100 }]).expect(400);
    await j([{ accountId: acct.CASH, debit: 100 }, { accountId: acct.CAPITAL, credit: 100 }], 'owner', D(-3)).expect(400);
    await j([{ accountId: acct.CASH, debit: 100 }, { accountId: acct.CAPITAL, credit: 100 }], 'om').expect(403);
    await j([{ accountId: acct.CASH, debit: 100 }, { accountId: acct.RECEIVABLE, credit: 100 }]).expect(400); // receivable needs a customer
    await j([{ accountId: acct.CASH, debit: 100 }, { accountId: acct.CAPITAL, customerId: cust, credit: 100 }]).expect(400);
  });

  it('the database itself refuses an unbalanced entry and any edit or delete', async () => {
    const fy = await prisma.financialYear.findFirstOrThrow({ where: { label: '2026-27' } });
    const owner = await prisma.user.findFirstOrThrow();
    const e = await prisma.journalEntry.findFirstOrThrow();
    const client = new Client({ connectionString: process.env.TEST_DATABASE_URL });
    await client.connect();
    try {
      const one = async (sql: string, args: unknown[] = []) => { try { await client.query('BEGIN'); await client.query(sql, args); await client.query('COMMIT'); return 'ok'; } catch (err) { await client.query('ROLLBACK'); return String((err as Error).message); } };
      const id = '11111111-1111-4111-8111-111111111111';
      expect(await one(`WITH e AS (INSERT INTO journal_entries (id, number, type, entry_date, financial_year_id, narration, created_by_id) VALUES ($1,'RAW/1','JOURNAL',now(),$2,'x',$3))
        INSERT INTO journal_lines (id, entry_id, account_id, debit, credit) VALUES (gen_random_uuid(),$1,$4,5,0),(gen_random_uuid(),$1,$5,0,4)`, [id, fy.id, owner.id, acct.CASH, acct.CAPITAL])).toMatch(/not_balanced/);
      expect(await one('UPDATE journal_entries SET narration = $1 WHERE id = $2', ['hacked', e.id])).toMatch(/./);
      expect(await one('UPDATE journal_entries SET narration = $1 WHERE id = $2', ['hacked', e.id])).not.toBe('ok');
      expect(await one('DELETE FROM journal_lines WHERE entry_id = $1', [e.id])).not.toBe('ok');
    } finally { await client.end(); }
  });

  it('records customer receipts against the customer and computes outstanding with FIFO ageing', async () => {
    await post('/accounting/opening-balances', 'acc').send({ date: '2026-03-01', lines: [{ accountId: acct.RECEIVABLE, customerId: cust, debit: 10000 }] }).expect(400); // before the year starts
    await post('/accounting/opening-balances', 'acc').send({ date: '2026-04-01', lines: [{ accountId: acct.RECEIVABLE, customerId: cust, debit: 10000 }] }).expect(201);
    // two sales-style debits: 20000 old (due 40 days ago), 30000 current
    const fy = await prisma.financialYear.findFirstOrThrow({ where: { label: '2026-27' } });
    const owner = await prisma.user.findFirstOrThrow();
    const sale = async (n: string, amt: number, dueAgo: number) => prisma.journalEntry.create({ data: { number: n, type: 'SALES_INVOICE', entryDate: new Date(D(dueAgo + 30)), financialYearId: fy.id, narration: n, createdById: owner.id, lines: { create: [
      { accountId: acct.RECEIVABLE, customerId: cust, debit: amt, dueDate: new Date(D(dueAgo)) }, { accountId: acct.SALES, credit: amt }] } } });
    await sale('T/1', 20000, 40); await sale('T/2', 30000, -10);
    await post('/accounting/vouchers', 'acc').send({ type: 'RECEIPT', date: D(2), narration: 'part pay', amount: 12000, cashBankId: acct.BANK, accountId: acct.RECEIVABLE, customerId: cust }).expect(201);
    const r = await get('/accounting/outstanding', 'acc').expect(200);
    const row = r.body.find((x: { id: string }) => x.id === cust);
    // 10000 opening (due 2026-04-01, very old) is paid first by FIFO, then 2000 of the 20000 sale
    expect(row.outstanding).toBe(48000);
    expect(row.overdue).toBe(18000); expect(row.d31_60).toBe(18000); expect(row.current).toBe(30000);
    expect(row.available).toBe(52000);
    const list = await get('/customers', 'owner').expect(200);
    expect(list.body.find((x: { id: string }) => x.id === cust).outstanding).toBe(48000);
    expect(r.body.find((x: { id: string }) => x.id === cust2)?.outstanding ?? 0).toBe(0);
  });

  it('keeps the trial balance and balance sheet balanced', async () => {
    const tb = (await get('/accounting/reports/trial-balance', 'acc').expect(200)).body;
    expect(tb.totalDebit).toBe(tb.totalCredit); expect(tb.totalDebit).toBeGreaterThan(0);
    const bs = (await get('/accounting/reports/balance-sheet', 'acc').expect(200)).body;
    expect(bs.difference).toBe(0);
    const pl = (await get('/accounting/reports/profit-loss?from=2026-04-01', 'acc').expect(200)).body;
    expect(pl.totalIncome).toBe(50000); expect(pl.totalExpense).toBe(20000); expect(pl.profit).toBe(30000);
  });

  it('shows a ledger with a running balance', async () => {
    const l = (await get(`/accounting/reports/ledger?accountId=${acct.BANK}`, 'acc').expect(200)).body;
    expect(l.rows[0].balance).toBe(500000);
    expect(l.closing).toBe(500000 - 20000 + 12000);
  });

  it('reverses a manual voucher exactly once and refuses reversing a reversal', async () => {
    const v = await post('/accounting/vouchers', 'owner').send({ type: 'EXPENSE', date: D(1), narration: 'Tea', amount: 250, cashBankId: acct.CASH, accountId: acct.SALARY }).expect(201);
    await post(`/accounting/vouchers/${v.body.id}/reverse`, 'accountant').send({ reason: 'mistake' }).expect(403);
    const r = await post(`/accounting/vouchers/${v.body.id}/reverse`, 'acc').send({ reason: 'mistake' }).expect(201);
    await post(`/accounting/vouchers/${v.body.id}/reverse`, 'acc').send({ reason: 'again' }).expect(400);
    await post(`/accounting/vouchers/${r.body.id}/reverse`, 'acc').send({ reason: 'x' }).expect(400);
    const list = (await get('/accounting/vouchers', 'acc').expect(200)).body;
    expect(list.find((x: { id: string }) => x.id === v.body.id).status).toMatch(/Reversed by RE/);
  });

  it('limits an outlet manager to their own outlet and cash vouchers', async () => {
    await post('/accounting/vouchers', 'om').send({ type: 'EXPENSE', date: D(1), narration: 'Elsewhere', amount: 10, cashBankId: acct.CASH, accountId: acct.SALARY, locationId: (await prisma.location.create({ data: { organizationId: orgId, code: 'AO2', name: 'AO2', type: 'OUTLET', stateCode: '09', address: 'x' } })).id }).expect(403);
    await post('/accounting/vouchers', 'om').send({ type: 'EXPENSE', date: D(1), narration: 'Mine', amount: 10, cashBankId: acct.CASH, accountId: acct.SALARY }).expect(201);
    const mine = (await get('/accounting/vouchers', 'om').expect(200)).body;
    expect(mine).toHaveLength(1);
    await get('/accounting/vouchers', 'se').expect(403);
  });

  it('books stock receipts at cost and keeps inventory equal to stock value', async () => {
    const grade = await prisma.grade.findFirstOrThrow(); const type = await prisma.feedType.findFirstOrThrow();
    const p = await prisma.product.create({ data: { sku: 'ACC-P', name: 'ACC-P', gradeId: grade.id, feedTypeId: type.id, weightPerBagG: 50000, hsnCode: '2309', gstRate: 0 } });
    const cw = await prisma.location.create({ data: { organizationId: orgId, code: 'ACW', name: 'ACW', type: 'CENTRAL_WAREHOUSE', stateCode: '09', address: 'x' } }).catch(() => null);
    const loc = cw?.id ?? (await prisma.location.findFirstOrThrow({ where: { type: 'CENTRAL_WAREHOUSE' } })).id;
    const before = (await get(`/accounting/reports/ledger?accountId=${acct.INVENTORY}`, 'acc')).body.closing;
    await post('/stock/documents', 'owner').send({ type: 'RECEIPT', locationId: loc, productId: p.id, bags: 100, unitCost: 1500, docDate: D(1) }).expect(201);
    await post('/stock/documents', 'owner').send({ type: 'DAMAGE', locationId: loc, productId: p.id, bags: 4, docDate: D(1), note: 'wet' }).expect(201);
    const after = (await get(`/accounting/reports/ledger?accountId=${acct.INVENTORY}`, 'acc')).body.closing;
    expect(after - before).toBe(96 * 1500);
  });
});
