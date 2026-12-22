import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { hashPassword } from '../src/auth/password';
import { PrismaService } from '../src/prisma/prisma.service';
import { resetRoles } from './reset-roles';

describe('receipts, visits, targets, reports', () => {
  let app: INestApplication; let prisma: PrismaService; let orgId: string;
  let cw: string, out1: string, pA: string, c1: string, c2: string, seId: string, bank: string, cash: string;
  const cookies: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const get = (url: string, who: string) => http().get(`/api/v1${url}`).set('Cookie', cookies[who]);
  const post = (url: string, who: string) => http().post(`/api/v1${url}`).set('X-Requested-With', 'akela').set('Cookie', cookies[who]);
  const D = (offset = 0) => new Date(Date.now() + 5.5 * 3600_000 - offset * 86400000).toISOString().slice(0, 10);
  const person = async (key: string, roleName: string, mobile: string, locationId?: string, territory?: string) => {
    const role = await prisma.role.findUniqueOrThrow({ where: { name: roleName } });
    const e = await prisma.employee.create({ data: { organizationId: orgId, code: key, name: key, mobile, locationId, territory, user: { create: { roleId: role.id, passwordHash: await hashPassword('password-for-tests'), mustChangePassword: false } } } });
    const res = await http().post('/api/v1/auth/login').set('X-Requested-With', 'akela').send({ identifier: mobile, password: 'password-for-tests' }).expect(204);
    cookies[key] = String(res.headers['set-cookie'][0]).split(';')[0];
    return e.id;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication(); configureApp(app); await app.init();
    prisma = app.get(PrismaService); await resetRoles(prisma);
    await prisma.$executeRawUnsafe('TRUNCATE journal_lines, journal_entries, number_series, financial_years, invoices, invoice_lines, credit_notes, credit_note_lines, price_rules RESTART IDENTITY CASCADE');
    orgId = (await prisma.organization.create({ data: { code: 'TEAM', name: 'Team Co', stateCode: '09', address: 'x' } })).id;
    const loc = async (code: string, type: 'CENTRAL_WAREHOUSE' | 'OUTLET') => (await prisma.location.create({ data: { organizationId: orgId, code, name: code, type, stateCode: '09', address: 'x' } })).id;
    cw = await loc('TCW', 'CENTRAL_WAREHOUSE'); out1 = await loc('TO1', 'OUTLET');
    await prisma.financialYear.create({ data: { organizationId: orgId, label: '2026-27', startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31') } });
    const grade = await prisma.grade.findFirstOrThrow(); const type = await prisma.feedType.findFirstOrThrow();
    pA = (await prisma.product.create({ data: { sku: 'TM-A', name: 'TM-A', gradeId: grade.id, feedTypeId: type.id, weightPerBagG: 50000, hsnCode: '2309', gstRate: 5 } })).id;
    await person('owner', 'Owner', '9840000001'); await person('head', 'Sales Head', '9840000002'); await person('acc', 'Accounts Manager', '9840000004');
    await person('wh', 'Warehouse Manager', '9840000005'); await person('om', 'Outlet Manager', '9840000006', out1);
    seId = await person('se', 'Sales Executive', '9840000003', undefined, 'Lucknow North'); await person('se2', 'Sales Executive', '9840000007');
    const cust = (n: number, locationId?: string) => prisma.customer.create({ data: { organizationId: orgId, name: `TC${n}`, businessName: `Team Cust ${n}`, mobile: `98400010${n}0`, category: 'DEALER', address: 'x', district: 'Lucknow', stateCode: '09', creditLimit: 1_000_000, creditDays: 30, assignedExecutiveId: seId, locationId } }).then((c) => c.id);
    c1 = await cust(1); c2 = await cust(2, out1);
    const o = await prisma.user.findFirstOrThrow({ where: { employee: { code: 'owner', organizationId: orgId } } });
    await prisma.priceRule.create({ data: { productId: pA, category: 'DEALER', rate: 2000, effectiveFrom: new Date('2026-01-01'), createdById: o.id } });
    await post('/stock/documents', 'owner').send({ type: 'RECEIPT', locationId: cw, productId: pA, bags: 300, unitCost: 1600, docDate: D(20) }).expect(201);
    bank = (await prisma.account.findUniqueOrThrow({ where: { systemKey: 'BANK' } })).id; cash = (await prisma.account.findUniqueOrThrow({ where: { systemKey: 'CASH' } })).id;
    // one full sale of 40 bags to c1 (80,000 before GST)
    const oid = (await post('/orders', 'se').send({ customerId: c1, orderDate: D(), submit: true, lines: [{ productId: pA, bags: 40 }] }).expect(201)).body.id;
    await post(`/orders/${oid}/approve`, 'head').send({}).expect(201); await post(`/orders/${oid}/assign`, 'wh').send({}).expect(201);
    const l = (await get(`/orders/${oid}`, 'head')).body.lines[0].id;
    const d = (await post('/dispatches', 'wh').send({ orderId: oid, dispatchDate: D(), vehicleNo: 'UP32AB9999', driverName: 'Ram', lines: [{ orderLineId: l, bags: 40 }] }).expect(201)).body;
    await post('/invoices', 'acc').send({ dispatchId: d.id }).expect(201);
  });
  afterAll(async () => { await app.close(); }, 30000);

  it('records a customer receipt and reduces what the customer owes', async () => {
    expect((await get('/reports/customers/ageing', 'acc')).body.find((x: { id: string }) => x.id === c1).outstanding).toBe(84000);
    await post('/payments/receipts', 'se').send({}).expect(403);
    await post('/payments/receipts', 'acc').send({ customerId: c1, date: D(), amount: 30000, mode: 'Cash', cashBankId: bank }).expect(400); // cash needs a cash account
    const r = await post('/payments/receipts', 'acc').send({ customerId: c1, date: D(), amount: 30000, mode: 'UPI', cashBankId: bank, reference: 'UTR123' }).expect(201);
    expect(r.body.number).toMatch(/^RV\//);
    expect((await get('/reports/customers/ageing', 'acc')).body.find((x: { id: string }) => x.id === c1).outstanding).toBe(54000);
    const list = (await get('/payments/receipts', 'acc')).body;
    expect(list[0].amount).toBe(30000); expect(list[0].mode).toBe('UPI');
    expect((await get('/customers', 'owner')).body.find((x: { id: string }) => x.id === c1).outstanding).toBe(54000);
  });

  it('keeps visits private to the executive and tracks follow-ups', async () => {
    await post('/visits', 'se2').send({ customerId: c1, visitDate: D(), purpose: 'Intro' }).expect(201); // any executive can visit any customer
    await post('/visits', 'se').send({ customerId: c1, visitDate: D(), purpose: 'Price talk', nextFollowUp: D(-3) }).expect(201);
    await post('/visits', 'head').send({ customerId: c1, visitDate: D(), purpose: 'Sales head visit' }).expect(201); // sales head can log visits
    await post('/visits', 'se').send({ customerId: c1, visitDate: D(1), purpose: 'Old', nextFollowUp: D(3) }).expect(400); // follow-up before visit? D(3) is earlier than D(1)
    const v2 = await post('/visits', 'se').send({ customerId: c2, visitDate: D(2), purpose: 'Collect payment', nextFollowUp: D(1) }).expect(201);
    expect((await get('/visits', 'se2')).body).toHaveLength(1); // only their own
    expect((await get('/visits', 'head')).body.length).toBe(4);
    const f = (await get('/visits/followups', 'se')).body;
    expect(f.find((x: { id: string }) => x.id === v2.body.id).status).toBe('Overdue');
    await post(`/visits/${v2.body.id}/done`, 'se2').expect(404);
    await post(`/visits/${v2.body.id}/done`, 'se').expect(201);
    expect((await get('/visits/followups', 'se')).body).toHaveLength(1);
  });

  it('sets targets and measures achievement from invoices', async () => {
    const month = D().slice(0, 7);
    await post('/team/targets', 'se').send({ employeeId: seId, month, bags: 100 }).expect(403);
    await post('/team/targets', 'head').send({ employeeId: seId, month, bags: 100 }).expect(201);
    await post('/team/targets', 'head').send({ employeeId: seId, month, bags: 80 }).expect(201); // changing it again is allowed and audited
    const t = (await get(`/team/targets?month=${month}`, 'head')).body.find((x: { executive: string }) => x.executive.includes('se '));
    expect(t.target).toBe(80); expect(t.achieved).toBe(40); expect(t.percent).toBe('50%');
    const p = (await get('/team/performance', 'head')).body.find((x: { executive: string }) => x.executive.startsWith('se '));
    expect(p.monthSales).toBe(80000); expect(p.orders).toBe(1); expect(p.visits).toBe(2);
    expect((await get('/team/executives', 'head')).body.length).toBe(2);
    expect((await get('/team/territories', 'head')).body[0].territory).toBe('Lucknow North');
    expect(await prisma.auditLog.count({ where: { action: 'TARGET_SET' } })).toBe(2);
  });

  it('serves each report only to the people it is meant for', async () => {
    const owner = (await get('/reports/summary/owner', 'owner').expect(200)).body;
    expect(owner.sections[0].rows.find((r: [string]) => r[0].startsWith('Sales'))[1]).toBe(80000);
    await get('/reports/summary/owner', 'head').expect(403);
    const sales = (await get('/reports/summary/sales', 'head').expect(200)).body;
    expect(sales.sections[0].rows[0]).toEqual(['se', 40, 80000]);
    await get('/reports/summary/sales', 'se').expect(403);
    const mine = (await get('/reports/summary/executive', 'se').expect(200)).body;
    expect(mine.sections[0].rows[0][2]).toBe(80000);
    expect((await get('/reports/summary/executive', 'se2').expect(200)).body.sections[0].rows).toHaveLength(0);
    const wh = (await get('/reports/summary/warehouse', 'wh').expect(200)).body;
    expect(wh.sections[0].rows.find((r: string[]) => r[1].startsWith('TM-A'))[2]).toBe(260);
    await get('/reports/summary/nonsense', 'owner').expect(400);
  });

  it('compares outlets, and an outlet manager sees only their own', async () => {
    const all = (await get('/reports/outlets/compare', 'owner').expect(200)).body;
    expect(all.length).toBeGreaterThanOrEqual(2);
    const mine = (await get('/reports/outlets/compare', 'om').expect(200)).body;
    expect(mine).toHaveLength(1); expect(mine[0].outlet).toBe('TO1');
    const hist = (await get('/reports/customers/history', 'se').expect(200)).body.find((x: { id: string }) => x.id === c1);
    expect(hist.orders).toBe(1); expect(hist.lastVisit).not.toBe('');
    expect((await get('/reports/customers/payments', 'head')).body).toHaveLength(1);
  });
});
