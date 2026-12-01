import assert from 'node:assert/strict';
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { bootstrapRuntimeSecrets } from './bootstrap.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'boaa-bootstrap-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const volume = path.join(root, 'volume');
  const bootstrap = () => bootstrapRuntimeSecrets(volume, process.getuid(), process.getgid());
  return {
    root,
    volume,
    vertex: path.join(volume, 'vertex'),
    token: path.join(volume, 'boaa-runtime-token'),
    bootstrap,
  };
}

const linux = { skip: process.platform !== 'linux' };

test('initializes an empty runtime volume with a Vertex mount target and a stable private token', linux, async (t) => {
  const { volume, vertex, token, bootstrap } = await fixture(t);
  await bootstrap();
  const secret = await readFile(token, 'utf8');
  assert.match(secret, /^[a-f0-9]{64}$/);
  assert.equal((await lstat(token)).mode & 0o777, 0o600);
  assert.equal((await lstat(volume)).mode & 0o777, 0o700);
  assert.ok((await lstat(vertex)).isDirectory());
  assert.deepEqual(await readdir(vertex), []);
  assert.deepEqual((await readdir(volume)).sort(), ['boaa-runtime-token', 'vertex']);
  await bootstrap();
  assert.equal(await readFile(token, 'utf8'), secret);
});

test('repairs an older volume and preserves its token and existing Vertex files and permissions', linux, async (t) => {
  const { volume, vertex, token, bootstrap } = await fixture(t);
  await mkdir(volume);
  const secret = '0123456789abcdef'.repeat(4);
  await writeFile(token, secret, { mode: 0o600 });
  await bootstrap();
  assert.equal(await readFile(token, 'utf8'), secret);
  await chmod(vertex, 0o750);
  await writeFile(path.join(vertex, 'existing'), 'keep');
  await bootstrap();
  assert.equal(await readFile(path.join(vertex, 'existing'), 'utf8'), 'keep');
  assert.equal((await lstat(vertex)).mode & 0o777, 0o750);
});

test('rejects symlinks and invalid mount targets without modifying their destinations', linux, async (t) => {
  const { root, volume, vertex, token, bootstrap } = await fixture(t);
  const elsewhere = path.join(root, 'elsewhere');
  await mkdir(elsewhere);
  await symlink(elsewhere, volume);
  await assert.rejects(bootstrap(), /runtime_secrets_directory_invalid/);
  assert.deepEqual(await readdir(elsewhere), []);
  await rm(volume);
  await mkdir(volume);
  await symlink(elsewhere, vertex);
  await assert.rejects(bootstrap(), /runtime_secrets_directory_invalid/);
  assert.deepEqual(await readdir(elsewhere), []);
  await rm(vertex);
  await writeFile(vertex, 'keep');
  await assert.rejects(bootstrap(), /runtime_secrets_directory_invalid/);
  assert.equal(await readFile(vertex, 'utf8'), 'keep');
  await rm(vertex);
  const target = path.join(elsewhere, 'secret');
  await writeFile(target, 'a'.repeat(64), { mode: 0o400 });
  await symlink(target, token);
  await assert.rejects(bootstrap(), /runtime_token_invalid/);
  assert.equal((await lstat(target)).mode & 0o777, 0o400);
});
