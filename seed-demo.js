// Adds clearly labelled DEMO data and test logins to a LOCAL database.
// Run from the project folder, after "npm run build" and "npm run db:migrate":  node seed-demo.js
require('dotenv/config');
const { randomBytes } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const { hashPassword } = require('./dist/auth/password');
const { seedRoles } = require('./dist/auth/seed-roles');

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url || process.env.NODE_ENV === 'production' || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
    throw new Error('Refusing to run: demo data is only for a database on your own computer.');
  }
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    await seedRoles(db);
    const org =
      (await db.organization.findFirst()) ??
      (await db.organization.create({ data: { code: 'DEMO', name: 'DEMO Company', stateCode: '09', address: 'Demo address' } }));
    const organizationId = org.id;
    if (!(await db.financialYear.findFirst({ where: { organizationId } }))) {
      const now = new Date(Date.now() + 5.5 * 3600_000);
      const y = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
      await db.financialYear.create({ data: { organizationId, label: `${y}-${String(y + 1).slice(2)}`, startDate: new Date(Date.UTC(y, 3, 1)), endDate: new Date(Date.UTC(y + 1, 2, 31)) } });
    }

    const location = (code, name, type) =>
      db.location.upsert({
        where: { organizationId_code: { organizationId, code } },
        update: {},
        create: { organizationId, code, name, type, stateCode: '09', district: 'Lucknow', address: 'Demo address' },
      });
    if (!(await db.location.findFirst({ where: { organizationId, type: 'CENTRAL_WAREHOUSE' } }))) {
      await location('DEMO-CW', 'DEMO Central Warehouse', 'CENTRAL_WAREHOUSE');
    }
    await location('DEMO-GD1', 'DEMO Godown', 'GODOWN');
    const outlet = await location('DEMO-OUT1', 'DEMO Outlet', 'OUTLET');

    for (const grade of await db.grade.findMany({ where: { name: { in: ['Premium', 'Heavy', 'Healthy'] } } })) {
      for (const type of await db.feedType.findMany({ where: { name: { in: ['Pre-starter', 'Starter', 'Finisher'] } } })) {
        const sku = `DEMO-${grade.name}-${type.name}`.toUpperCase();
        await db.product.upsert({
          where: { sku },
          update: {},
          // HSN and GST are placeholders for testing. Confirm real values with your CA.
          create: { sku, name: `DEMO ${grade.name} ${type.name}`, gradeId: grade.id, feedTypeId: type.id, weightPerBagG: 50000, hsnCode: '2309', gstRate: 0 },
        });
      }
    }

    const password = `Demo-${randomBytes(6).toString('hex')}`;
    const passwordHash = await hashPassword(password);
    const logins = [];
    const people = [
      ['DEMO-OWNER', 'Demo Owner', '9000000001', 'Owner'],
      ['DEMO-SALES', 'Demo Salesperson', '9000000002', 'Sales Executive'],
      ['DEMO-ACC', 'Demo Accounts Manager', '9000000003', 'Accounts Manager'],
      ['DEMO-WH', 'Demo Warehouse Manager', '9000000004', 'Warehouse Manager'],
      ['DEMO-OUTM', 'Demo Outlet Manager', '9000000005', 'Outlet Manager'],
      ['DEMO-HEAD', 'Demo Sales Head', '9000000006', 'Sales Head'],
    ];
    let salesId;
    for (const [code, name, mobile, roleName] of people) {
      let employee = await db.employee.findUnique({ where: { mobile }, include: { user: true } });
      if (employee && employee.code !== code) {
        console.log(`Skipped ${name}: mobile ${mobile} already belongs to someone else.`);
        continue;
      }
      // Keep your own Owner account if you already made one.
      if (!employee && roleName === 'Owner' && (await db.user.findFirst({ where: { role: { isSuperAdmin: true } } }))) continue;
      const role = await db.role.findUniqueOrThrow({ where: { name: roleName } });
      const access = { passwordHash, mustChangePassword: false, failedAttempts: 0, lockedUntil: null };
      if (!employee) {
        employee = await db.employee.create({
          data: {
            organizationId, code, name, mobile, locationId: roleName === 'Outlet Manager' ? outlet.id : null,
            user: { create: { roleId: role.id, ...access } },
          },
          include: { user: true },
        });
      } else {
        await db.user.update({ where: { employeeId: employee.id }, data: access });
      }
      if (roleName === 'Sales Executive') salesId = employee.id;
      logins.push([roleName, mobile]);
    }

    const customers = [
      ['9800000001', 'DEMO Sharma Feeds', 'DEALER', salesId, null],
      ['9800000002', 'DEMO Verma Distributors', 'DISTRIBUTOR', salesId, null],
      ['9800000003', 'DEMO Khan Poultry Farm', 'FARMER', salesId, null],
      ['9800000004', 'DEMO Gupta Feed Shop', 'RETAILER', null, outlet.id],
    ];
    for (const [mobile, businessName, category, assignedExecutiveId, locationId] of customers) {
      if (await db.customer.findFirst({ where: { organizationId, businessName } })) continue;
      await db.customer.create({
        data: { organizationId, name: businessName, businessName, mobile, category, assignedExecutiveId, locationId, address: 'Demo address', district: 'Lucknow', stateCode: '09', creditLimit: 100000, creditDays: 30 },
      });
    }

    console.log('\nDemo data is ready. Sign in at http://localhost:3000\n');
    for (const [role, mobile] of logins) console.log(`  ${role.padEnd(20)} ${mobile}`);
    console.log(`\n  Password for all of the above: ${password}\n  (Running this again gives a new password.)\n`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
