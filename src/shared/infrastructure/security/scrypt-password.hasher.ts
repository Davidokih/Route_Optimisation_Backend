import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

import bcrypt from 'bcryptjs';

import type { PasswordHasher } from '../../application/ports';

const KEY_LEN = 64;

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, KEY_LEN, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

/**
 * Password hashing with Node's built-in scrypt. Unlike pure-JS bcryptjs (~100 ms of
 * main-thread CPU per hash), scrypt runs on libuv's thread pool, so logins never
 * stall the event loop that carries rider telemetry (NFR1).
 * Format: `scrypt$<salt-hex>$<key-hex>`. Legacy bcrypt hashes still verify.
 */
export class ScryptPasswordHasher implements PasswordHasher {
  async hash(plain: string): Promise<string> {
    const salt = randomBytes(16);
    const key = await scryptAsync(plain, salt);
    return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
  }

  async verify(plain: string, stored: string): Promise<boolean> {
    if (stored.startsWith('$2')) return bcrypt.compare(plain, stored); // legacy bcrypt
    const [scheme, saltHex, keyHex] = stored.split('$');
    if (scheme !== 'scrypt' || !saltHex || !keyHex) return false;
    const expected = Buffer.from(keyHex, 'hex');
    const actual = await scryptAsync(plain, Buffer.from(saltHex, 'hex'));
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
}
