/**
 * Seeds demo operational accounts (administrators are never seeded - create your
 * own with the admin console's setup screen or `npm run create-admin`):
 *   dispatchers - D-001 Lagos Dispatcher (all zones, morning shift)
 *   riders      - R-001..R-N with rider-app logins
 *
 *   npm run seed -- --riders 25
 */
import mongoose from 'mongoose';

import { MongoDispatcherRepository } from '../src/modules/dispatchers';
import { DISPATCH_ZONES } from '../src/modules/dispatchers';
import { MongoRiderProfileRepository } from '../src/modules/riders';
import { loadEnv } from '../src/shared/config/env';
import { connectMongo } from '../src/shared/infrastructure/database/mongo';
import { ScryptPasswordHasher } from '../src/shared/infrastructure/security/scrypt-password.hasher';

const arg = (name: string, fallback: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? Number(process.argv[i + 1]) : fallback;
};

async function main() {
  const env = loadEnv();
  const riderCount = arg('riders', 50);
  await connectMongo(env.MONGODB_URI, env.MONGODB_DB);
  const dispatchers = new MongoDispatcherRepository();
  const riders = new MongoRiderProfileRepository();
  const hasher = new ScryptPasswordHasher();

  console.log('dispatchers:');
  if (!(await dispatchers.findByEmail('dispatcher@routeopt.local'))) {
    await dispatchers.create({
      staffCode: 'D-001', name: 'Lagos Dispatcher', email: 'dispatcher@routeopt.local', phone: '+2348000000001',
      passwordHash: await hasher.hash('Dispatch@12345'), zones: DISPATCH_ZONES, shift: 'MORNING', active: true,
    });
    console.log('  + D-001 dispatcher@routeopt.local');
  }

  console.log(`riders (${riderCount}):`);
  const riderPassword = await hasher.hash('Rider@12345');
  for (let n = 1; n <= riderCount; n++) {
    const code = String(n).padStart(3, '0');
    if (await riders.get(`R-${code}`)) continue;
    const van = n % 10 === 0;
    await riders.create({
      riderId: `R-${code}`, name: `Rider ${n}`, email: `rider${code}@fleet.local`, phone: `+23480${String(10000000 + n)}`,
      passwordHash: riderPassword, vehicleType: van ? 'VAN' : 'MOTORCYCLE', capacityKg: van ? 120 : 25, active: true,
    });
  }
  console.log('Done.\n  dispatcher: dispatcher@routeopt.local / Dispatch@12345\n  riders:     riderNNN@fleet.local / Rider@12345');
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
