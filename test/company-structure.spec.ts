import { PrismaService } from '../src/prisma/prisma.service';

describe('company structure constraints', () => {
  let prisma: PrismaService;
  let organizationId: string;

  const location = (code: string, extra: Record<string, unknown> = {}) => ({
    organizationId, code, name: `Test ${code}`, type: 'GODOWN' as const,
    stateCode: '09', address: 'Test address', ...extra,
  });

  beforeAll(async () => {
    prisma = new PrismaService();
    const org = await prisma.organization.create({
      data: { code: 'TEST', name: 'Test Org', stateCode: '09', address: 'Test address' },
    });
    organizationId = org.id;
  });

  afterAll(async () => {
    await prisma.location.deleteMany({ where: { organizationId } });
    await prisma.organization.delete({ where: { id: organizationId } });
    await prisma.$disconnect();
  });

  it('allows several godowns and outlets', async () => {
    await prisma.location.create({ data: location('G1') });
    await prisma.location.create({ data: location('G2') });
    await prisma.location.create({ data: location('O1', { type: 'OUTLET' }) });
    await prisma.location.create({ data: location('O2', { type: 'OUTLET' }) });
    expect(await prisma.location.count({ where: { organizationId } })).toBe(4);
  });

  it('allows only one central warehouse per organization', async () => {
    await prisma.location.create({ data: location('CW1', { type: 'CENTRAL_WAREHOUSE' }) });
    await expect(
      prisma.location.create({ data: location('CW2', { type: 'CENTRAL_WAREHOUSE' }) }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('rejects a duplicate location code', async () => {
    await expect(prisma.location.create({ data: location('G1') })).rejects.toMatchObject({
      code: 'P2002',
    });
  });

  it.each([
    ['lower-case code', { code: 'bad' }, 'locations_code_format'],
    ['blank name', { name: '   ' }, 'locations_name_not_blank'],
    ['bad state code', { stateCode: 'UP' }, 'locations_state_code_format'],
    ['malformed GSTIN', { gstin: '09INVALID' }, 'locations_gstin_format'],
    ['GSTIN from another state', { gstin: '27ABCDE1234F1Z5' }, 'locations_gstin_state'],
  ])('rejects %s', async (_label, extra, constraint) => {
    await expect(prisma.location.create({ data: location('X1', extra) })).rejects.toThrow(
      constraint,
    );
  });

  it('accepts a well-formed GSTIN matching the state', async () => {
    const created = await prisma.location.create({
      data: location('G3', { gstin: '09ABCDE1234F1Z5' }),
    });
    expect(created.gstin).toBe('09ABCDE1234F1Z5');
  });

  it('will not delete an organization that has locations', async () => {
    await expect(prisma.organization.delete({ where: { id: organizationId } })).rejects.toThrow();
  });
});
