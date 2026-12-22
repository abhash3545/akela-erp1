import { loadEnv } from '../src/config/env';

describe('loadEnv', () => {
  it('applies defaults', () => {
    const env = loadEnv({ DATABASE_URL: 'postgresql://u:p@localhost:5432/db' });
    expect(env).toMatchObject({ PORT: 3000, NODE_ENV: 'development' });
  });

  it('names the bad field without leaking its value', () => {
    expect(() => loadEnv({ DATABASE_URL: 'mysql://u:hunter2@host/db' })).toThrow(
      /^Invalid environment configuration: DATABASE_URL$/,
    );
  });
});
