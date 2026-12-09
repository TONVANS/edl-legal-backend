import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { EmployeesService } from '../employees/employees.service';
import { MobileAuthService } from './mobile-auth.service';

const APP_KEY = 'mobile-app-key-for-unit-tests-0123456789';
const JWT_SECRET = 'employee-jwt-secret-for-unit-tests-012345';
const ISSUER = 'edl-core-dev';
const AUDIENCE = 'edms';

function makeConfig(overrides: Record<string, string | undefined> = {}) {
  const values: Record<string, string | undefined> = {
    MOBILE_APP_KEY: APP_KEY,
    MOBILE_JWT_TTL: '7d',
    EDL_CORE_JWT_SECRET: JWT_SECRET,
    EDL_CORE_JWT_ISSUER: ISSUER,
    EDL_CORE_JWT_AUDIENCE: AUDIENCE,
    ...overrides,
  };
  return {
    get: <T = string>(key: string): T | undefined =>
      values[key] as T | undefined,
    getOrThrow: <T = string>(key: string): T => {
      const val = values[key];
      if (val === undefined) {
        throw new Error(`Missing config ${key}`);
      }
      return val as T;
    },
  } as unknown as ConfigService;
}

describe('MobileAuthService', () => {
  const jwtService = new JwtService();
  let employees: { resolveFromClaims: jest.Mock };

  beforeEach(() => {
    employees = {
      resolveFromClaims: jest.fn().mockResolvedValue({
        id: '11111111-2222-4333-8444-555555555555',
        employeeId: 'EDL-0789',
        fullName: 'ສົມພອນ ແກ້ວມະນີ',
        isActive: true,
      }),
    };
  });

  it('issues a valid HS256 employee JWT when X-App-Key matches', async () => {
    const service = new MobileAuthService(
      makeConfig(),
      jwtService,
      employees as unknown as EmployeesService,
    );

    const res = await service.createSession(APP_KEY, {
      employeeId: 'EDL-0789',
      fullName: '  ສົມພອນ ແກ້ວມະນີ  ',
      department: '  HR  ',
      branch: '   ',
      email: 'somphone@edl.com.la',
    });

    expect(employees.resolveFromClaims).toHaveBeenCalledWith({
      employeeId: 'EDL-0789',
      fullName: 'ສົມພອນ ແກ້ວມະນີ',
      department: 'HR',
      branch: undefined,
      email: 'somphone@edl.com.la',
      phone: undefined,
    });
    expect(res.tokenType).toBe('Bearer');
    expect(res.expiresIn).toBe(7 * 86400);
    expect(res.employee).toEqual({
      id: '11111111-2222-4333-8444-555555555555',
      employeeId: 'EDL-0789',
      fullName: 'ສົມພອນ ແກ້ວມະນີ',
    });

    const verified = jwtService.verify<Record<string, unknown>>(
      res.accessToken,
      {
        secret: JWT_SECRET,
        algorithms: ['HS256'],
        issuer: ISSUER,
        audience: AUDIENCE,
      },
    );
    expect(verified).toMatchObject({
      employeeId: 'EDL-0789',
      fullName: 'ສົມພອນ ແກ້ວມະນີ',
      department: 'HR',
      email: 'somphone@edl.com.la',
      iss: ISSUER,
      aud: AUDIENCE,
    });
    expect(verified.branch).toBeUndefined();
    expect(verified.typ).toBeUndefined();
  });

  it('throws 404 when MOBILE_APP_KEY is not configured', async () => {
    const service = new MobileAuthService(
      makeConfig({ MOBILE_APP_KEY: undefined }),
      jwtService,
      employees as unknown as EmployeesService,
    );

    await expect(
      service.createSession(APP_KEY, {
        employeeId: 'EDL-0789',
        fullName: 'Test',
      }),
    ).rejects.toThrow(NotFoundException);
    expect(employees.resolveFromClaims).not.toHaveBeenCalled();
  });

  it('throws 401 when X-App-Key is missing or wrong', async () => {
    const service = new MobileAuthService(
      makeConfig(),
      jwtService,
      employees as unknown as EmployeesService,
    );

    await expect(
      service.createSession(undefined, {
        employeeId: 'EDL-0789',
        fullName: 'Test',
      }),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      service.createSession('wrong-key', {
        employeeId: 'EDL-0789',
        fullName: 'Test',
      }),
    ).rejects.toThrow(UnauthorizedException);

    expect(employees.resolveFromClaims).not.toHaveBeenCalled();
  });

  it('throws 401 when the employee is inactive', async () => {
    employees.resolveFromClaims.mockResolvedValueOnce({
      id: '11111111-2222-4333-8444-555555555555',
      employeeId: 'EDL-0789',
      fullName: 'Inactive Employee',
      isActive: false,
    });

    const service = new MobileAuthService(
      makeConfig(),
      jwtService,
      employees as unknown as EmployeesService,
    );

    await expect(
      service.createSession(APP_KEY, {
        employeeId: 'EDL-0789',
        fullName: 'Inactive Employee',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });
});
