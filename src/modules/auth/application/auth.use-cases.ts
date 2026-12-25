import type { AuthenticatedUser, Clock, Logger, PasswordHasher, Role } from '../../../shared/application/ports';
import { silentLogger } from '../../../shared/infrastructure/logger';
import { normalizeEmail } from '../../../shared/domain/account';
import { UnauthorizedError } from '../../../shared/domain/errors';
import type { AccountDirectory, TokenService } from './ports';

/**
 * Authentication against three separate account stores. The caller states which
 * console it is logging into, so an admin email can never authenticate as a rider
 * (and vice versa) even if the same address exists in two collections.
 */
export class AuthUseCases {
  private readonly directories: Map<Role, AccountDirectory>;

  constructor(
    directories: AccountDirectory[],
    private readonly hasher: PasswordHasher,
    private readonly tokens: TokenService,
    private readonly clock: Clock,
    private readonly logger: Logger = silentLogger,
  ) {
    this.directories = new Map(directories.map((d) => [d.role, d]));
  }

  async login(role: Role, email: string, password: string) {
    const directory = this.directories.get(role);
    if (!directory) throw new UnauthorizedError();
    const account = await directory.findForLogin(normalizeEmail(email));
    if (!account || !account.active || !(await this.hasher.verify(password, account.passwordHash))) {
      const reason = !account ? 'unknown email' : !account.active ? 'account disabled' : 'wrong password';
      this.logger.warn('auth: login failed', { realm: role, email: normalizeEmail(email), reason });
      throw new UnauthorizedError('Invalid email or password');
    }
    this.logger.info('auth: login', { realm: role, email: account.email, id: account.id, ...account.claims });
    await directory.recordLogin(account.id, new Date(this.clock.now()));
    const claims: AuthenticatedUser = { sub: account.id, email: account.email, name: account.name, role, ...account.claims };
    return { token: this.tokens.sign(claims), user: { ...(await directory.profile(account.id)), role } };
  }

  async me(user: AuthenticatedUser) {
    const profile = await this.directories.get(user.role)?.profile(user.sub);
    if (!profile || profile.active === false) throw new UnauthorizedError();
    return { ...profile, role: user.role };
  }
}
