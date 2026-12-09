import {
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, timingSafeEqual } from 'crypto';
import { parseDurationSeconds } from '../../common/utils/duration';
import { EmployeesService } from '../employees/employees.service';
import { MobileSessionDto } from './dto/mobile-session.dto';
import type { AuthenticatedEmployee } from './strategies/employee-jwt.strategy';

export interface MobileSessionResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  expiresAt: string;
  employee: AuthenticatedEmployee;
}

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function normalizeOptional(value: string | undefined): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

@Injectable()
export class MobileAuthService {
  private readonly appKeyHash: Buffer | null;
  private readonly jwtSecret: string | null;
  private readonly issuer: string;
  private readonly audience: string;
  private readonly ttlSeconds: number;

  constructor(
    config: ConfigService,
    private readonly jwtService: JwtService,
    private readonly employees: EmployeesService,
  ) {
    const appKey = config.get<string>('MOBILE_APP_KEY');
    const secret = config.get<string>('EDL_CORE_JWT_SECRET');
    this.appKeyHash = appKey ? sha256(appKey) : null;
    this.jwtSecret = secret ?? null;
    this.issuer = config.getOrThrow<string>('EDL_CORE_JWT_ISSUER');
    this.audience = config.get<string>('EDL_CORE_JWT_AUDIENCE') ?? 'edms';
    this.ttlSeconds = parseDurationSeconds(
      config.get<string>('MOBILE_JWT_TTL') ?? '7d',
    );
  }

  async createSession(
    providedAppKey: string | undefined,
    dto: MobileSessionDto,
  ): Promise<MobileSessionResponse> {
    if (!this.appKeyHash || !this.jwtSecret) {
      throw new NotFoundException('Mobile session authentication is disabled');
    }

    if (
      !providedAppKey ||
      !timingSafeEqual(sha256(providedAppKey), this.appKeyHash)
    ) {
      throw new UnauthorizedException('Invalid mobile app key');
    }

    const fullName = dto.fullName.trim();
    const department = normalizeOptional(dto.department);
    const branch = normalizeOptional(dto.branch);
    const email = normalizeOptional(dto.email);
    const phone = normalizeOptional(dto.phone);

    const employee = await this.employees.resolveFromClaims({
      employeeId: dto.employeeId,
      fullName,
      department,
      branch,
      email,
      phone,
    });

    if (!employee.isActive) {
      throw new UnauthorizedException('Employee is inactive');
    }

    const payload: Record<string, string> = {
      employeeId: employee.employeeId,
      fullName: employee.fullName,
      ...(department ? { department } : {}),
      ...(branch ? { branch } : {}),
      ...(email ? { email } : {}),
      ...(phone ? { phone } : {}),
    };

    const accessToken = await this.jwtService.signAsync(payload, {
      secret: this.jwtSecret,
      algorithm: 'HS256',
      issuer: this.issuer,
      audience: this.audience,
      expiresIn: this.ttlSeconds,
    });

    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn: this.ttlSeconds,
      expiresAt: new Date(Date.now() + this.ttlSeconds * 1000).toISOString(),
      employee: {
        id: employee.id,
        employeeId: employee.employeeId,
        fullName: employee.fullName,
      },
    };
  }
}
