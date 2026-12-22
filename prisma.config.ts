import 'dotenv/config';
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { defineConfig } from 'prisma/config';

const schema = path.join('prisma', 'schema.prisma');

// Normal machines use Prisma's native migration engine. PRISMA_CLI_WASM=1 is only for
// networks that cannot download it; it can generate SQL (migrate diff) but not deploy.
export default process.env.PRISMA_CLI_WASM
  ? defineConfig({
      schema,
      experimental: { adapter: true },
      engine: 'js',
      adapter: async () => new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
    })
  : defineConfig({ schema });
