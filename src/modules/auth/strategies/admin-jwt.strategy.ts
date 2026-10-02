import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import type { Request } from 'express';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ACCESS_COOKIE,
  ADMIN_AUDIENCE,
  ADMIN_TOKEN_TYPE,
} from '../auth.constants';
import type { AdminJwtPayload, AuthenticatedAdmin } from '../interfaces';

function cookieExtractor(req: Request): string | null {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[ACCESS_COOKIE];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

@Injectable()
export class AdminJwtStrategy extends PassportStrategy(Strategy, 'admin-jwt') {
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        ExtractJwt.fromAuthHeaderAsBearerToken(),
        cookieExtractor,
      ]),
      secretOrKey: config.getOrThrow<string>('JWT_ADMIN_SECRET'),
      algorithms: ['HS256'],
      issuer: config.getOrThrow<string>('JWT_ADMIN_ISSUER'),
      audience: ADMIN_AUDIENCE,
      ignoreExpiration: false,
    });
  }

  async validate(payload: AdminJwtPayload): Promise<AuthenticatedAdmin> {
    if (payload.typ !== ADMIN_TOKEN_TYPE || typeof payload.sub !== 'string') {
      throw new UnauthorizedException();
    }
    const admin = await this.prisma.adminUser.findUnique({
      where: { id: payload.sub },
    });
    if (!admin || !admin.isActive) {
      throw new UnauthorizedException();
    }
    return {
      id: admin.id,
      username: admin.username,
      fullName: admin.fullName,
      role: admin.role,
    };
  }
}
