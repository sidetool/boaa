import { randomBytes } from 'node:crypto';
import { chmod, chown, lstat, mkdir, open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function bootstrapRuntimeSecrets(directory, uid = 1000, gid = 1000) {
  const file = directory + '/boaa-runtime-token';
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (!(await lstat(directory)).isDirectory()) throw new Error('runtime_secrets_directory_invalid');
  // The API later mounts Vertex credentials inside this read-only volume.
  const vertex = directory + '/vertex';
  try {
    await mkdir(vertex, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (!(await lstat(vertex)).isDirectory()) throw new Error('runtime_secrets_directory_invalid', { cause: error });
  }
  const stat = await lstat(file).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (stat && (!stat.isFile() || stat.isSymbolicLink())) throw new Error('runtime_token_invalid');
  if (!stat) {
    const handle = await open(file, 'wx', 0o600);
    try {
      await handle.writeFile(randomBytes(32).toString('hex'));
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
  if (!/^[a-f0-9]{64}$/.test(await readFile(file, 'utf8'))) throw new Error('runtime_token_invalid');
  await chown(file, uid, gid);
  await chown(directory, uid, gid);
  await chmod(file, 0o600);
  await chmod(directory, 0o700);
}

// Fixed named-volume location; no credential is accepted over HTTP or printed.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await bootstrapRuntimeSecrets('/run/secrets');
}
