const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
require('dotenv').config();

/** Rebuilds the test database from the committed migration SQL, in order. */
module.exports = async () => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !new URL(url).pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must be set and its database name must end in _test');
  }
  process.env.DATABASE_URL = url;
  process.env.NODE_ENV = 'test';

  const dir = path.join(__dirname, '..', 'prisma', 'migrations');
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name, 'migration.sql');
      if (fs.existsSync(file)) await client.query(fs.readFileSync(file, 'utf8'));
    }
  } finally {
    await client.end();
  }
};
