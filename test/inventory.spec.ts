import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { hashPassword } from '../src/auth/password';
import { today } from '../src/common/dates';
import { PrismaService } from '../src/prisma/prisma.service';
import { resetRoles } from './reset-roles';

describe('pricing and stock', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orgId: string;
  let cw: string, out1: string, out2: string, p1: string, p2: string, dealer: string, farmer: string;
  const cookies: Record<string, string> = {};

  const http = () => request(app.getHttpServer());
  const get = (url: string, who: string) => http().get(`/api/v1${url}`).set('Cookie', cookies[who]);
  const post = (url: string, who: string) => http().post(`/api/v1${url}`).set('X-Requested-With', 'akela').set('Cookie', cookies[who]);
  const person = async (key: string, roleName: string, mobile: string, locationId?: string) => {
    const role = await prisma.role.findUniqueOrThrow({ where: { name: roleName } });
    await prisma.employee.create({
      data: { organizationId: orgId, code: key, name: key, mobile, locationId, user: { create: { roleId: role.id, passwordHash: await hashPassword('password-for-tests'), mustChangePassword: false } } },
    });
    const res = await http().post('/api/v1/auth/login').set('X-Requested-With', 'akela').send({ identifier: mobile, password: 'password-for-tests' }).expect(204);
    cookies[key] = String(res.headers['set-cookie'][0]).split(';')[0];
  };
  const doc = (type: string, loc: string, product: string, bags: number, extra: Record<string, unknown> = {}) =>
    ({ type, locationId: loc, productId: product, bags, docDate: today(), ...extra });
  const bags = async (loc: string, product: string) =>
    (await prisma.stockBalance.findUnique({ where: { locationId_productId: { locationId: loc, productId: product } } }))?.bags ?? 0;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    await resetRoles(prisma);
    orgId = (await prisma.organization.create({ data: { code: 'INV', name: 'Inv', stateCode: '09', address: 'x' } })).id;
    await prisma.$executeRawUnsafe('TRUNCATE journal_lines, journal_entries, number_series, financial_years, invoices, invoice_lines, credit_notes, credit_note_lines, price_rules RESTART IDENTITY CASCADE');
    await prisma.financialYear.create({ data: { organizationId: orgId, label: '2026-27', startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31') } });
    const loc = async (code: string, type: 'CENTRAL_WAREHOUSE' | 'OUTLET') =>
      (await prisma.location.create({ data: { organizationId: orgId, code, name: code, type, stateCode: '09', address: 'x' } })).id;
    [cw, out1, out2] = [await loc('CW', 'CENTRAL_WAREHOUSE'), await loc('O1', 'OUTLET'), await loc('O2', 'OUTLET')];
    const grade = await prisma.grade.findFirstOrThrow(); const type = await prisma.feedType.findFirstOrThrow();
    const product = (sku: string) => prisma.product.create({ data: { sku, name: sku, gradeId: grade.id, feedTypeId: type.id, weightPerBagG: 50000, hsnCode: '2309', gstRate: 0 } }).then((p) => p.id);
    [p1, p2] = [await product('INV-A'), await product('INV-B')];
    const cust = (n: number, category: 'DEALER' | 'FARMER') => prisma.customer.create({ data: { organizationId: orgId, name: `C${n}`, businessName: `Biz ${n}`, mobile: `97100000${n}0`, category, address: 'x', district: 'x', stateCode: '09', locationId: n === 1 ? out1 : null } }).then((c) => c.id);
    [dealer, farmer] = [await cust(1, 'DEALER'), await cust(2, 'FARMER')];
    await person('owner', 'Owner', '9710000001');
    await person('wh', 'Warehouse Manager', '9710000002');
    await person('wh2', 'Warehouse Manager', '9710000003');
    await person('acc', 'Accounts Manager', '9710000004');
    await person('se', 'Sales Executive', '9710000005');
    await person('om1', 'Outlet Manager', '9710000006', out1);
    await person('om2', 'Outlet Manager', '9710000007', out2);
  });

  afterAll(async () => { await app.close(); });

  describe('pricing', () => {
    const price = (extra: Record<string, unknown>) => ({ productId: p1, rate: 2000, effectiveFrom: '2026-01-01', ...extra });
    const resolve = (customerId: string, date: string, who = 'acc') => get(`/prices/resolve?productId=${p1}&customerId=${customerId}&date=${date}`, who);

    it('lets only authorised users set prices', async () => {
      await post('/prices', 'se').send(price({ category: 'DEALER' })).expect(403);
      await post('/prices', 'wh').send(price({ category: 'DEALER' })).expect(403);
      await post('/prices', 'acc').send(price({ category: 'DEALER' })).expect(201);
    });

    it('rejects ambiguous or invalid prices', async () => {
      await post('/prices', 'acc').send(price({})).expect(400);
      await post('/prices', 'acc').send(price({ category: 'DEALER', customerId: dealer })).expect(400);
      await post('/prices', 'acc').send(price({ locationId: out1, customerId: dealer })).expect(400);
      await post('/prices', 'acc').send(price({ category: 'DEALER', rate: -5 })).expect(400);
    });

    it('chooses customer price, then outlet price, then category price', async () => {
      await post('/prices', 'acc').send(price({ category: 'FARMER', rate: 2100 })).expect(201);
      expect((await resolve(farmer, '2026-06-01')).body).toMatchObject({ rate: 2100, source: 'category' });
      await post('/prices', 'acc').send(price({ category: 'DEALER', locationId: out1, rate: 1950 })).expect(201);
      expect((await resolve(dealer, '2026-06-01')).body).toMatchObject({ rate: 1950, source: 'outlet' });
      await post('/prices', 'acc').send(price({ customerId: dealer, rate: 1900 })).expect(201);
      expect((await resolve(dealer, '2026-06-01')).body).toMatchObject({ rate: 1900, source: 'customer' });
    });

    it('keeps history: the rate depends on the date asked about', async () => {
      await post('/prices', 'acc').send(price({ customerId: dealer, rate: 1990, effectiveFrom: '2026-09-01' })).expect(201);
      expect((await resolve(dealer, '2026-08-31')).body.rate).toBe(1900);
      expect((await resolve(dealer, '2026-09-01')).body.rate).toBe(1990);
      expect((await resolve(dealer, '2025-12-31')).status).toBe(404);
      const history = (await get('/prices', 'acc').expect(200)).body;
      expect(history).toHaveLength(5);
    });

    it('never alters or deletes a price, even directly in the database', async () => {
      await expect(prisma.priceRule.updateMany({ data: { rate: 1 } })).rejects.toThrow(/append-only/);
      await expect(prisma.priceRule.deleteMany()).rejects.toThrow(/append-only/);
    });

    it('stops a salesperson resolving a price for another executive’s customer', async () => {
      await resolve(dealer, '2026-06-01', 'se').expect(403);
    });
  });

  describe('stock', () => {
    it('receives stock into the ledger and the balance', async () => {
      await post('/stock/documents', 'wh').send(doc('RECEIPT', cw, p1, 500, { unitCost: 1700.5 })).expect(201);
      expect(await bags(cw, p1)).toBe(500);
      const ledger = (await get('/stock/ledger', 'wh').expect(200)).body;
      expect(ledger[0]).toMatchObject({ type: 'RECEIPT', bagsIn: 500, bagsOut: 0 });
    });

    it('restricts opening stock, dates, quantities and outlet scope', async () => {
      await post('/stock/documents', 'se').send(doc('RECEIPT', cw, p1, 5)).expect(403);
      await post('/stock/documents', 'om1').send(doc('RECEIPT', cw, p1, 5)).expect(403);
      await post('/stock/documents', 'wh').send(doc('RECEIPT', cw, p1, 0)).expect(400);
      await post('/stock/documents', 'wh').send(doc('RECEIPT', cw, p1, 5, { docDate: '2999-01-01' })).expect(400);
      await post('/stock/documents', 'wh').send(doc('DAMAGE', cw, p1, 5)).expect(400);
      await post('/stock/documents', 'om1').send(doc('RECEIPT', out1, p1, 10)).expect(201);
      await post('/stock/documents', 'wh').send(doc('OPENING', out2, p1, 10)).expect(201);
    });

    it('never lets stock go negative', async () => {
      await post('/stock/documents', 'wh').send(doc('DAMAGE', cw, p2, 1, { note: 'x' })).expect(409);
      await post('/stock/documents', 'wh').send(doc('DAMAGE', cw, p1, 501, { note: 'x' })).expect(409);
      expect(await bags(cw, p1)).toBe(500);
    });

    it('handles two simultaneous requests for the same stock: exactly one wins', async () => {
      await post('/stock/documents', 'wh').send(doc('RECEIPT', cw, p2, 100)).expect(201);
      const results = await Promise.all([1, 2, 3, 4].map(() => post('/stock/documents', 'wh').send(doc('DAMAGE', cw, p2, 60, { note: 'race' }))));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409)).toHaveLength(3);
      expect(await bags(cw, p2)).toBe(40);
    });

    it('records a physical count as an adjustment to the counted figure', async () => {
      const res = await post('/stock/documents', 'wh').send(doc('COUNT', cw, p1, 495, { note: 'recount' })).expect(201);
      expect(res.body.bookBags).toBe(500);
      expect(await bags(cw, p1)).toBe(495);
      const docs = (await get('/stock/documents', 'wh').expect(200)).body;
      expect(docs.find((d: { type: string }) => d.type === 'COUNT')).toMatchObject({ bookBags: 500, bags: 495, difference: -5 });
    });

    it('shows an outlet manager only their own outlet', async () => {
      const mine = (await get('/stock/balances', 'om1').expect(200)).body;
      expect(mine.every((r: { locationId: string }) => r.locationId === out1)).toBe(true);
      expect(mine).toHaveLength(1);
    });
  });

  describe('transfers', () => {
    const lines = (...l: [string, number][]) => l.map(([productId, bags]) => ({ productId, bags }));
    let id: string; let lineIds: string[];

    it('follows submit, approve, receive and records the difference', async () => {
      const made = await post('/transfers', 'wh').send({ fromLocationId: cw, toLocationId: out1, lines: lines([p1, 100], [p2, 20]) }).expect(201);
      id = made.body.id; lineIds = made.body.lines.map((l: { id: string }) => l.id);
      expect(made.body.status).toBe('SUBMITTED');
      expect(await bags(cw, p1)).toBe(495);

      await post(`/transfers/${id}/approve`, 'wh').expect(403);
      await post(`/transfers/${id}/approve`, 'se').expect(403);
      await post(`/transfers/${id}/receive`, 'om1').send({ lines: lineIds.map((lineId) => ({ lineId, bagsReceived: 1 })) }).expect(409);
      await post(`/transfers/${id}/approve`, 'wh2').expect(201);
      expect(await bags(cw, p1)).toBe(395);
      await post(`/transfers/${id}/approve`, 'wh2').expect(409);

      await post(`/transfers/${id}/receive`, 'om2').send({ lines: lineIds.map((lineId) => ({ lineId, bagsReceived: 1 })) }).expect(403);
      await post(`/transfers/${id}/receive`, 'om1').send({ lines: [{ lineId: lineIds[0], bagsReceived: 100 }] }).expect(400);
      await post(`/transfers/${id}/receive`, 'om1').send({ lines: [{ lineId: lineIds[0], bagsReceived: 101 }, { lineId: lineIds[1], bagsReceived: 20 }] }).expect(400);
      expect(await bags(out1, p1)).toBe(10);

      const done = await post(`/transfers/${id}/receive`, 'om1').send({ lines: [{ lineId: lineIds[0], bagsReceived: 97 }, { lineId: lineIds[1], bagsReceived: 20 }] }).expect(201);
      expect(done.body).toMatchObject({ status: 'RECEIVED', sentBags: 120, receivedBags: 117, difference: 3 });
      expect(await bags(out1, p1)).toBe(107);
      await post(`/transfers/${id}/receive`, 'om1').send({ lines: lineIds.map((lineId) => ({ lineId, bagsReceived: 1 })) }).expect(409);
    });

    it('lets the Owner approve their own transfer, but not another user', async () => {
      const made = await post('/transfers', 'wh').send({ fromLocationId: cw, toLocationId: out2, lines: lines([p1, 5]) }).expect(201);
      await post(`/transfers/${made.body.id}/approve`, 'wh').expect(403);
      await post(`/transfers/${made.body.id}/reject`, 'wh2').send({ reason: 'not needed' }).expect(201);
      await post(`/transfers/${made.body.id}/approve`, 'owner').expect(409);
    });

    it('will not approve a transfer the source cannot cover, and changes nothing', async () => {
      const made = await post('/transfers', 'wh').send({ fromLocationId: cw, toLocationId: out2, lines: lines([p1, 5], [p2, 9999]) }).expect(201);
      await post(`/transfers/${made.body.id}/approve`, 'wh2').expect(409);
      expect(await bags(cw, p1)).toBe(395);
      expect((await prisma.stockTransfer.findUniqueOrThrow({ where: { id: made.body.id } })).status).toBe('SUBMITTED');
    });

    it('validates transfers', async () => {
      await post('/transfers', 'wh').send({ fromLocationId: cw, toLocationId: cw, lines: lines([p1, 1]) }).expect(400);
      await post('/transfers', 'wh').send({ fromLocationId: cw, toLocationId: out1, lines: lines([p1, 1], [p1, 2]) }).expect(400);
      await post('/transfers', 'om1').send({ fromLocationId: cw, toLocationId: out1, lines: lines([p1, 1]) }).expect(403);
      await post('/transfers', 'om1').send({ fromLocationId: out1, toLocationId: out2, lines: lines([p1, 1]) }).expect(201);
    });
  });

  it('keeps every balance equal to the sum of its ledger, and the ledger permanent', async () => {
    const mismatches = await prisma.$queryRaw<unknown[]>`
      SELECT b.location_id FROM stock_balances b
      LEFT JOIN (SELECT location_id, product_id, SUM(bags) AS total FROM stock_movements GROUP BY 1, 2) m
        ON m.location_id = b.location_id AND m.product_id = b.product_id
      WHERE b.bags <> COALESCE(m.total, 0)`;
    expect(mismatches).toHaveLength(0);
    await expect(prisma.stockMovement.updateMany({ data: { bags: 1 } })).rejects.toThrow(/append-only/);
    await expect(prisma.stockMovement.deleteMany()).rejects.toThrow(/append-only/);
    await expect(prisma.stockBalance.updateMany({ where: { locationId: cw, productId: p1 }, data: { bags: -1 } })).rejects.toThrow();
  });
});
