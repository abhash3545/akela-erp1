import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { hashPassword } from '../src/auth/password';
import { resetRoles } from './reset-roles';
import { PrismaService } from '../src/prisma/prisma.service';

describe('locations, products and customers', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let orgId: string;
  const cookies: Record<string, string> = {};
  let outletId: string;

  const http = () => request(app.getHttpServer());
  const get = (url: string, who: string) => http().get(`/api/v1${url}`).set('Cookie', cookies[who]);
  const send = (method: 'post' | 'patch', url: string, who: string) =>
    http()[method](`/api/v1${url}`).set('X-Requested-With', 'akela').set('Cookie', cookies[who]);

  const person = async (key: string, roleName: string, mobile: string, locationId?: string) => {
    const role = await prisma.role.findUniqueOrThrow({ where: { name: roleName } });
    await prisma.employee.create({
      data: {
        organizationId: orgId, code: key, name: key, mobile, locationId,
        user: { create: { roleId: role.id, passwordHash: await hashPassword('password-for-tests'), mustChangePassword: false } },
      },
    });
    const res = await http().post('/api/v1/auth/login').set('X-Requested-With', 'akela')
      .send({ identifier: mobile, password: 'password-for-tests' }).expect(204);
    cookies[key] = String(res.headers['set-cookie'][0]).split(';')[0];
  };

  const customer = (n: number, extra: Record<string, unknown> = {}) => ({
    name: `Customer ${n}`, businessName: `Traders ${n}`, mobile: `98000000${String(n).padStart(2, '0')}`,
    address: 'Test', district: 'Lucknow', stateCode: '09', category: 'DEALER', ...extra,
  });

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    await resetRoles(prisma);
    orgId = (await prisma.organization.create({ data: { code: 'MASTERS', name: 'Masters', stateCode: '09', address: 'Test' } })).id;
    await person('owner', 'Owner', '9700000001');
    const outlet = await send('post', '/locations', 'owner')
      .send({ code: 'OUT1', name: 'Outlet 1', type: 'OUTLET', address: 'Test', stateCode: '09' }).expect(201);
    outletId = outlet.body.id;
    await person('se1', 'Sales Executive', '9700000002');
    await person('se2', 'Sales Executive', '9700000003');
    await person('accounts', 'Accounts Manager', '9700000004');
    await person('outlet', 'Outlet Manager', '9700000005', outletId);
    await person('nooutlet', 'Outlet Manager', '9700000006');
    await person('acct', 'Accountant', '9700000007');
  });

  afterAll(async () => {
    await app.close();
  });

  it('lets only the owner manage locations and checks the GSTIN state', async () => {
    const body = { code: 'G1', name: 'Godown', type: 'GODOWN', address: 'Test', stateCode: '09' };
    await send('post', '/locations', 'accounts').send(body).expect(403);
    await send('post', '/locations', 'owner').send({ ...body, gstin: '27ABCDE1234F1Z5' }).expect(400);
    await send('post', '/locations', 'owner').send(body).expect(201);
    await send('post', '/locations', 'owner').send(body).expect(409);
  });

  it('manages products using the seeded grades and feed types', async () => {
    const grades = (await get('/grades', 'owner').expect(200)).body;
    const types = (await get('/feed-types', 'owner').expect(200)).body;
    expect(grades.map((g: { name: string }) => g.name).sort()).toEqual(['Healthy', 'Heavy', 'Premium']);
    const body = { sku: 'pr-st-50', name: 'Premium Starter', gradeId: grades[0].id, feedTypeId: types[0].id, weightPerBagKg: 50, hsnCode: '2309', gstRate: 0 };
    await send('post', '/products', 'se1').send(body).expect(403);
    const made = await send('post', '/products', 'owner').send(body).expect(201);
    expect(made.body).toMatchObject({ sku: 'PR-ST-50', weightPerBagKg: 50, gstRate: 0 });
    await send('post', '/products', 'owner').send(body).expect(409);
    await send('post', '/products', 'owner').send({ ...body, sku: 'X', hsnCode: '23' }).expect(400);
    await get('/products', 'se1').expect(200);
  });

  it('lets only the accountant create customers, while every sales executive can see them all', async () => {
    await send('post', '/customers', 'se1').send(customer(1)).expect(403);
    await send('post', '/customers', 'accounts').send(customer(1)).expect(403);
    await send('post', '/customers', 'outlet').send(customer(1)).expect(403);
    const made = await send('post', '/customers', 'acct').send(customer(1)).expect(201);
    expect(made.body).toMatchObject({ creditLimit: 0 });
    expect(made.body.code).toMatch(/^C\d{6}$/);
    expect((await get('/customers', 'se1')).body).toHaveLength(1);
    expect((await get('/customers', 'se2')).body).toHaveLength(1);
    await send('patch', `/customers/${made.body.id}`, 'se2').send({ name: 'X' }).expect(403);
  });

  it('keeps credit terms away from the accountant and sales staff', async () => {
    await send('post', '/customers', 'acct').send(customer(2, { creditLimit: 100000 })).expect(403);
    const made = await send('post', '/customers', 'acct').send(customer(2)).expect(201);
    const updated = await send('patch', `/customers/${made.body.id}`, 'accounts')
      .send({ creditLimit: 250000.5, creditDays: 30 }).expect(200);
    expect(updated.body).toMatchObject({ creditLimit: 250000.5, creditDays: 30 });
  });

  it('warns about duplicates until confirmed', async () => {
    const again = customer(3, { mobile: customer(1).mobile });
    const res = await send('post', '/customers', 'owner').send(again).expect(409);
    expect(res.body.message).toMatch(/Possible duplicate of C\d{6} Traders 1/);
    await send('post', '/customers', 'owner').send({ ...again, confirmDuplicate: true }).expect(201);
  });

  it('limits an outlet manager to the customers of their own outlet', async () => {
    const made = await send('post', '/customers', 'owner').send(customer(4, { locationId: outletId })).expect(201);
    expect(made.body.locationId).toBe(outletId);
    expect((await get('/customers', 'outlet')).body).toHaveLength(1);
    expect((await get('/customers', 'nooutlet')).body).toHaveLength(0);
  });
});
