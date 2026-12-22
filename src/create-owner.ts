/** One-time setup, run from a terminal. There is deliberately no web endpoint for this. */
import 'reflect-metadata';
import 'dotenv/config';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { audit } from './audit/audit';
import { hashPassword } from './auth/password';
import { seedRoles } from './auth/seed-roles';
import { mobile, password } from './common/schemas';
import { PrismaService } from './prisma/prisma.service';

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();
let hidden = false;
const out = rl as unknown as { _writeToOutput(s: string): void };
const write = out._writeToOutput?.bind(rl);
out._writeToOutput = (s) => { if (!hidden) write?.(s); };

async function ask<T>(label: string, schema: z.ZodType<T>, secret = false): Promise<T> {
  for (;;) {
    process.stdout.write(`${label}: `);
    hidden = secret;
    const { value, done } = await lines.next();
    hidden = false;
    if (secret) process.stdout.write('\n');
    if (done) throw new Error('Input ended');
    const result = schema.safeParse(value.trim());
    if (result.success) return result.data;
    console.log(`  ${result.error.issues[0].message}`);
  }
}

async function main() {
  const prisma = new PrismaService();
  try {
    await seedRoles(prisma);
    if (await prisma.user.findFirst({ where: { role: { isSuperAdmin: true } } })) {
      throw new Error('An Owner already exists.');
    }
    const required = z.string().min(1, 'required').max(200);
    let org = await prisma.organization.findFirst();
    const orgInput = org ? null : {
      code: 'AKELA',
      name: await ask('Company name', required),
      stateCode: await ask('GST state code (2 digits, e.g. 09 for Uttar Pradesh)', z.string().regex(/^\d{2}$/, 'two digits')),
      address: await ask('Company address', required),
    };
    const name = await ask('Your name', required);
    const phone = await ask('Your mobile number (used to sign in)', mobile);
    const secret = await ask('Password (10+ characters, hidden)', password, true);
    if ((await ask('Repeat password', password, true)) !== secret) throw new Error('Passwords do not match.');
    const passwordHash = await hashPassword(secret);

    await prisma.$transaction(async (tx) => {
      org ??= await tx.organization.create({ data: orgInput! });
      // Accounting needs a financial year (April to March) before anything can be posted.
      if (!(await tx.financialYear.findFirst({ where: { organizationId: org.id } }))) {
        const now = new Date(Date.now() + 5.5 * 3600_000);
        const y = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
        await tx.financialYear.create({ data: { organizationId: org.id, label: `${y}-${String(y + 1).slice(2)}`, startDate: new Date(Date.UTC(y, 3, 1)), endDate: new Date(Date.UTC(y + 1, 2, 31)) } });
      }
      const role = await tx.role.findUniqueOrThrow({ where: { name: 'Owner' } });
      const employee = await tx.employee.create({
        data: {
          organizationId: org.id, code: 'OWNER', name, mobile: phone,
          user: { create: { roleId: role.id, passwordHash, mustChangePassword: false } },
        },
      });
      await audit(tx, { action: 'OWNER_CREATED', entity: 'employee', entityId: employee.id });
    });
    console.log('Owner created. You can now sign in.');
  } finally {
    rl.close();
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
