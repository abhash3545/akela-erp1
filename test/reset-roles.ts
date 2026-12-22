import { PrismaClient } from '@prisma/client';
import { DEFAULT_ROLES } from '../src/auth/permissions';
import { seedRoles } from '../src/auth/seed-roles';

/** Suites share one database, so each starts from the default permissions. */
export async function resetRoles(db: PrismaClient) {
  await seedRoles(db);
  for (const [name, grants] of Object.entries(DEFAULT_ROLES)) {
    const { id: roleId } = await db.role.findUniqueOrThrow({ where: { name } });
    await db.rolePermission.deleteMany({ where: { roleId } });
    await db.rolePermission.createMany({
      data: Object.entries(grants).flatMap(([module, actions]) => actions.map((action) => ({ roleId, module, action }))),
    });
  }
}
