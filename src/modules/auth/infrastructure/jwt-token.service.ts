import jwt, { type SignOptions } from 'jsonwebtoken';

import type { AuthenticatedUser } from '../../../shared/application/ports';
import { UnauthorizedError } from '../../../shared/domain/errors';
import type { TokenService } from '../application/ports';

export class JwtTokenService implements TokenService {
  constructor(
    private readonly secret: string,
    private readonly expiresIn: string,
  ) {}

  sign(claims: AuthenticatedUser): string {
    return jwt.sign(claims, this.secret, { expiresIn: this.expiresIn } as SignOptions);
  }

  verify(token: string): AuthenticatedUser {
    try {
      const { sub, email, role, name, riderId, staffCode, isSuperAdmin } = jwt.verify(token, this.secret) as AuthenticatedUser;
      return { sub, email, role, name, riderId, staffCode, isSuperAdmin };
    } catch {
      throw new UnauthorizedError('Invalid or expired token');
    }
  }
}
