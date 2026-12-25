/**
 * Creates a super admin in the `admins` collection from the terminal.
 *
 *   npm run create-admin -- --name "Your Name" --email you@example.com --password "S3cure!pass"
 *
 * Works at any time (not only on first run), because whoever can run it already
 * has access to the server and its database.
 */
import mongoose from 'mongoose';

import { AdminUseCases, MongoAdminRepository } from '../src/modules/admins';
import type { AuditService } from '../src/modules/audit';
import { loadEnv } from '../src/shared/config/env';
import { connectMongo } from '../src/shared/infrastructure/database/mongo';
import { ScryptPasswordHasher } from '../src/shared/infrastructure/security/scrypt-password.hasher';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const name = arg('name');
  const email = arg('email');
  const password = arg('password');
  const phone = arg('phone');
  if (!name || !email || !password) {
    console.error('Usage: npm run create-admin -- --name "Your Name" --email you@example.com --password "min 8 chars" [--phone +234...]');
    process.exit(1);
  }
  if (password.length < 8) {
    console.error('Password must be at least 8 characters.');
    process.exit(1);
  }
  const env = loadEnv();
  await connectMongo(env.MONGODB_URI, env.MONGODB_DB);
  const noAudit = { record: async () => undefined } as unknown as AuditService;
  const admins = new AdminUseCases(new MongoAdminRepository(), new ScryptPasswordHasher(), noAudit);
  const created = await admins.createSuperAdmin({ name, email, password, phone });
  console.log(`Super admin created: ${created.name} <${created.email}>. Sign in at the admin console.`);
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error((err as Error).message);
  await mongoose.disconnect();
  process.exit(1);
});
