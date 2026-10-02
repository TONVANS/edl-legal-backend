import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { parseDurationSeconds } from '../../common/utils/duration';
import { AppThrottlerModule } from '../../config/throttler.config';
import { ADMIN_AUDIENCE } from './auth.constants';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { RefreshTokenService } from './refresh-token.service';
import { AdminJwtStrategy } from './strategies/admin-jwt.strategy';

@Module({
  imports: [
    PassportModule,
    AppThrottlerModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_ADMIN_SECRET'),
        signOptions: {
          algorithm: 'HS256',
          issuer: config.getOrThrow<string>('JWT_ADMIN_ISSUER'),
          audience: ADMIN_AUDIENCE,
          expiresIn: parseDurationSeconds(
            config.getOrThrow<string>('JWT_ADMIN_ACCESS_TTL'),
          ),
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, RefreshTokenService, AdminJwtStrategy],
  exports: [RefreshTokenService],
})
export class AuthModule {}
