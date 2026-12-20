import { test } from 'vitest';
import { buildServer } from '../src/index';
test('mini register', async () => {
  console.log('building');
  const { app } = await buildServer({ dbPath: ':memory:', publicUrl: 'http://127.0.0.1:4620' });
  console.log('built');
  const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email: 'a@b.test', password: 'password123', name: 'A', orgName: 'Org' } });
  console.log('status', res.statusCode, res.body.slice(0, 50));
  await app.close();
});
