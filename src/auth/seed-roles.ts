import { PrismaClient } from '@prisma/client';
import { DEFAULT_ROLES } from './permissions';

/** Creates missing roles only, so the Owner's later changes are never overwritten. */
export async function seedRoles(db: PrismaClient) {
  for (const [name, grants] of Object.entries(DEFAULT_ROLES)) {
    if (await db.role.findUnique({ where: { name } })) continue;
    await db.role.create({
      data: {
        name,
        isSuperAdmin: name === 'Owner',
        permissions: {
          create: Object.entries(grants).flatMap(([module, actions]) =>
            actions.map((action) => ({ module, action })),
          ),
        },
      },
    });
  }
}
