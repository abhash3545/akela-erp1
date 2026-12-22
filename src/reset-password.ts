/** Run from a terminal when a login is locked or the password is forgotten. There is deliberately no web endpoint for this. */
import 'reflect-metadata';
import 'dotenv/config';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { audit } from './audit/audit';
import { hashPassword } from './auth/password';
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
    const phone = await ask('Mobile number of the account', mobile);
    const employee = await prisma.employee.findFirst({ where: { mobile: phone }, include: { user: true } });
    if (!employee?.user) throw new Error('No login exists for that mobile number.');
    const secret = await ask('New password (10+ characters, hidden)', password, true);
    if ((await ask('Repeat password', password, true)) !== secret) throw new Error('Passwords do not match.');
    const passwordHash = await hashPassword(secret);
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: employee.user!.id }, data: { passwordHash, failedAttempts: 0, lockedUntil: null, isActive: true, mustChangePassword: true } });
      await tx.session.deleteMany({ where: { userId: employee.user!.id } });
      await audit(tx, { action: 'PASSWORD_RESET_CLI', entity: 'user', entityId: employee.user!.id });
    });
    console.log('Done. The account is unlocked. Sign in with the new password; you will be asked to choose another.');
  } finally {
    rl.close();
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
