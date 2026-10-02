import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import {
  ExtractJwt,
  Strategy,
  StrategyOptionsWithoutRequest,
} from 'passport-jwt';
import { resolveEmployeeJwtKey } from '../../../config/employee-jwt.config';
import { EmployeesService } from '../../employees/employees.service';
import { ADMIN_TOKEN_TYPE } from '../auth.constants';

/** Shape of `req.user` after `EmployeeJwtGuard`. */
export interface AuthenticatedEmployee {
  /** Internal Employee.id (UUID), use for all foreign keys. */
  id: string;
  /** EDL business ID from the token (e.g. EDL-0789). */
  employeeId: string;
  fullName: string;
}

// Column sizes of `employees` (prisma/schema.prisma).
const MAX_EMPLOYEE_ID = 50;
const MAX_FULL_NAME = 255;
const MAX_DEPARTMENT = 100;
const MAX_BRANCH = 100;
const MAX_EMAIL = 255;
const MAX_PHONE = 50;

/**
 * Required claim: a non-empty string of at most `max` chars, else 401.
 * With `trim: false` (identifiers) surrounding whitespace is rejected rather
 * than silently stripped, so a padded ID can never alias another employee.
 */
function requiredClaim(
  value: unknown,
  max: number,
  { trim }: { trim: boolean },
): string {
  if (typeof value !== 'string') {
    throw new UnauthorizedException('Missing required employee claims');
  }
  const result = trim ? value.trim() : value;
  if (
    result.length === 0 ||
    result.length > max ||
    (!trim && result !== value.trim())
  ) {
    throw new UnauthorizedException('Invalid employee claims');
  }
  return result;
}

/** Optional claim: non-string / blank values are ignored, long ones truncated. */
function optionalClaim(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, max) : undefined;
}

@Injectable()
export class EmployeeJwtStrategy extends PassportStrategy(
  Strategy,
  'employee-jwt',
) {
  constructor(
    config: ConfigService,
    private readonly employees: EmployeesService,
  ) {
    const key = resolveEmployeeJwtKey(config);
    const options = {
      // Bearer header only: employee tokens are never accepted from cookies.
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      algorithms: key.algorithms,
      issuer: config.getOrThrow<string>('EDL_CORE_JWT_ISSUER'),
      audience: config.get<string>('EDL_CORE_JWT_AUDIENCE') ?? 'edms',
      ignoreExpiration: false,
      ...(key.secretOrKeyProvider
        ? { secretOrKeyProvider: key.secretOrKeyProvider }
        : { secretOrKey: key.secretOrKey }),
    } as StrategyOptionsWithoutRequest;
    super(options);
  }

  async validate(
    claims: Record<string, unknown>,
  ): Promise<AuthenticatedEmployee> {
    // Defense in depth: an EDMS admin token must never act as an employee.
    if (claims.typ === ADMIN_TOKEN_TYPE) {
      throw new UnauthorizedException();
    }

    const employeeId = requiredClaim(claims.employeeId, MAX_EMPLOYEE_ID, {
      trim: false,
    });
    const fullName = requiredClaim(claims.fullName, MAX_FULL_NAME, {
      trim: true,
    });

    // Maps the EDL business ID to the internal UUID (JIT-creates the row on first contact).
    const employee = await this.employees.resolveFromClaims({
      employeeId,
      fullName,
      department: optionalClaim(claims.department, MAX_DEPARTMENT),
      branch: optionalClaim(claims.branch, MAX_BRANCH),
      email: optionalClaim(claims.email, MAX_EMAIL),
      phone: optionalClaim(claims.phone, MAX_PHONE),
    });
    if (!employee.isActive) {
      throw new UnauthorizedException('Employee is inactive');
    }

    return {
      id: employee.id,
      employeeId: employee.employeeId,
      fullName: employee.fullName,
    };
  }
}
