import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { hashPassword } from '../src/auth/password';
import { resetRoles } from './reset-roles';
import { PrismaService } from '../src/prisma/prisma.service';

const OWNER = { identifier: '9000000001', password: 'owner-password-1' };

describe('login, permissions and audit', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let owner: string;
  let salesId: string;

  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'patch' | 'put', url: string, cookie = '') =>
    http()[method](`/api/v1${url}`).set('X-Requested-With', 'akela').set('Cookie', cookie);
  const get = (url: string, cookie = '') => http().get(`/api/v1${url}`).set('Cookie', cookie);
  const signIn = async (identifier: string, password: string) => {
    const res = await send('post', '/auth/login').send({ identifier, password }).expect(204);
    return String(res.headers['set-cookie'][0]).split(';')[0];
  };
  const newEmployee = (code: string, mobile: string, role = 'Sales Executive') => ({
    code, name: `Test ${code}`, mobile, login: { role, temporaryPassword: 'temporary-pass-1' },
  });
  /** Creates an employee and completes the forced password change. */
  const staff = async (code: string, mobile: string, role: string) => {
    const res = await send('post', '/employees', owner).send(newEmployee(code, mobile, role)).expect(201);
    const cookie = await signIn(mobile, 'temporary-pass-1');
    await send('post', '/auth/change-password', cookie)
      .send({ currentPassword: 'temporary-pass-1', newPassword: 'permanent-pass-1' }).expect(204);
    return { id: res.body.id as string, cookie };
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    await resetRoles(prisma);
    const org = await prisma.organization.create({
      data: { code: 'AUTH', name: 'Auth Test', stateCode: '09', address: 'Test' },
    });
    const role = await prisma.role.findUniqueOrThrow({ where: { name: 'Owner' } });
    await prisma.employee.create({
      data: {
        organizationId: org.id, code: 'OWNER', name: 'Owner', mobile: OWNER.identifier,
        user: { create: { roleId: role.id, passwordHash: await hashPassword(OWNER.password), mustChangePassword: false } },
      },
    });
    owner = await signIn(OWNER.identifier, OWNER.password);
  });

  afterAll(async () => {
    await app.close();
  });

  it('denies every business route without a session', async () => {
    for (const url of ['/employees', '/roles', '/audit', '/auth/me']) await get(url).expect(401);
    await get('/employees', 'akela_session=forged').expect(401);
  });

  it('sets a protected cookie and stores only a hash of the token', async () => {
    const res = await send('post', '/auth/login').send(OWNER).expect(204);
    const header = String(res.headers['set-cookie'][0]);
    expect(header).toMatch(/HttpOnly/);
    expect(header).toMatch(/SameSite=Strict/);
    const token = header.split(';')[0].split('=')[1];
    expect(await prisma.session.findUnique({ where: { tokenHash: token.slice(0, 64) } })).toBeNull();
  });

  it('rejects writes without the anti-CSRF header', async () => {
    await http().post('/api/v1/auth/login').send(OWNER).expect(403);
  });

  it('gives the same answer for a wrong password and an unknown account', async () => {
    const a = await send('post', '/auth/login').send({ ...OWNER, password: 'nope' }).expect(401);
    const b = await send('post', '/auth/login').send({ identifier: '9111111111', password: 'nope' }).expect(401);
    expect(a.body).toEqual(b.body);
  });

  it('forces a temporary password to be changed', async () => {
    const res = await send('post', '/employees', owner).send(newEmployee('SE1', '9000000002')).expect(201);
    salesId = res.body.id;
    expect(JSON.stringify(res.body)).not.toMatch(/password|argon/i);
    const cookie = await signIn('9000000002', 'temporary-pass-1');
    await get('/employees', cookie).expect(403);
    const me = await get('/auth/me', cookie).expect(200);
    expect(me.body.mustChangePassword).toBe(true);
    await send('post', '/auth/change-password', cookie)
      .send({ currentPassword: 'temporary-pass-1', newPassword: 'short' }).expect(400);
    await send('post', '/auth/change-password', cookie)
      .send({ currentPassword: 'temporary-pass-1', newPassword: 'permanent-pass-1' }).expect(204);
  });

  it('enforces role permissions on the server, and applies changes at once', async () => {
    const cookie = await signIn('9000000002', 'permanent-pass-1');
    await get('/employees', cookie).expect(403);
    await get('/audit', cookie).expect(403);
    await send('put', '/roles/Sales%20Executive/permissions', cookie).send({ permissions: [] }).expect(403);
    await send('put', '/roles/Sales%20Executive/permissions', owner)
      .send({ permissions: ['employees.view'] }).expect(204);
    await get('/employees', cookie).expect(200);
    await send('put', '/roles/Owner/permissions', owner).send({ permissions: [] }).expect(400);
    await send('put', '/roles/Accountant/permissions', owner).send({ permissions: ['x.y'] }).expect(400);
  });

  it('stops a non-owner with employee rights from escalating', async () => {
    await send('put', '/roles/Sales%20Head/permissions', owner)
      .send({ permissions: ['employees.view', 'employees.create', 'employees.edit'] }).expect(204);
    const head = await staff('SH1', '9000000003', 'Sales Head');
    const ownerRow = await prisma.employee.findUniqueOrThrow({ where: { mobile: OWNER.identifier } });
    await send('post', '/employees', head.cookie).send(newEmployee('X1', '9000000004', 'Owner')).expect(403);
    await send('patch', `/employees/${salesId}`, head.cookie).send({ role: 'Owner' }).expect(403);
    await send('patch', `/employees/${ownerRow.id}`, head.cookie).send({ status: 'LEFT' }).expect(403);
    await send('post', `/employees/${salesId}/reset-password`, head.cookie)
      .send({ temporaryPassword: 'another-pass-1' }).expect(403);
    await send('patch', `/employees/${ownerRow.id}`, owner).send({ status: 'LEFT' }).expect(400);
  });

  it('rejects duplicates and unknown fields', async () => {
    await send('post', '/employees', owner).send(newEmployee('SE1', '9000000009')).expect(409);
    await send('post', '/employees', owner).send({ ...newEmployee('Z1', '9000000008'), isOwner: true }).expect(400);
  });

  it('ends sessions when an employee leaves', async () => {
    const cookie = await signIn('9000000002', 'permanent-pass-1');
    await send('patch', `/employees/${salesId}`, owner).send({ status: 'LEFT' }).expect(200);
    await get('/auth/me', cookie).expect(401);
    await send('post', '/auth/login').send({ identifier: '9000000002', password: 'permanent-pass-1' }).expect(401);
  });

  it('expires idle sessions and logs out', async () => {
    const cookie = await signIn(OWNER.identifier, OWNER.password);
    await send('post', '/auth/logout', cookie).expect(204);
    await get('/auth/me', cookie).expect(401);
    const other = await signIn(OWNER.identifier, OWNER.password);
    await prisma.session.updateMany({ data: { lastSeenAt: new Date(Date.now() - 9 * 3600_000) } });
    await get('/auth/me', other).expect(401);
    owner = await signIn(OWNER.identifier, OWNER.password);
  });

  it('locks an account after five wrong passwords', async () => {
    await staff('AC1', '9000000005', 'Accountant');
    for (let i = 0; i < 5; i++) {
      await send('post', '/auth/login').send({ identifier: '9000000005', password: 'wrong' }).expect(401);
    }
    await send('post', '/auth/login').send({ identifier: '9000000005', password: 'permanent-pass-1' }).expect(401);
  });

  it('keeps an audit trail that cannot be altered', async () => {
    const res = await get('/audit', owner).expect(200);
    const actions = res.body.map((r: { action: string }) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['LOGIN', 'LOGIN_FAILED', 'EMPLOYEE_CREATED', 'PERMISSIONS_CHANGED']));
    await expect(prisma.auditLog.updateMany({ data: { action: 'X' } })).rejects.toThrow(/append-only/);
    await expect(prisma.auditLog.deleteMany()).rejects.toThrow(/append-only/);
  });
});
