import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { parseDurationSeconds } from '../../common/utils/duration';
import { AppThrottlerModule } from '../../config/throttler.config';
import { EmployeesModule } from '../employees/employees.module';
import { ADMIN_AUDIENCE } from './auth.constants';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { MobileAuthController } from './mobile-auth.controller';
import { MobileAuthService } from './mobile-auth.service';
import { RefreshTokenService } from './refresh-token.service';
import { AdminJwtStrategy } from './strategies/admin-jwt.strategy';
import { EmployeeJwtStrategy } from './strategies/employee-jwt.strategy';

@Module({
  imports: [
    PassportModule,
    AppThrottlerModule,
    EmployeesModule,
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
  controllers: [AuthController, MobileAuthController],
  providers: [
    AuthService,
    MobileAuthService,
    RefreshTokenService,
    AdminJwtStrategy,
    EmployeeJwtStrategy,
  ],
  exports: [RefreshTokenService],
})
export class AuthModule {}
