import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import * as argon2 from 'argon2';
import request from 'supertest';
import { AdminRole, DeviceType } from '../src/generated/prisma/client';
import { FcmMessagingService } from '../src/modules/notifications/fcm-messaging.service';
import { BROADCAST_TOPIC } from '../src/modules/notifications/notifications.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { resetDb } from './utils/reset-db';
import { createTestApp } from './utils/test-app';

const SYNC_DEVICE_ROUTE = '/api/v1/mobile/sync-device';
const ADMIN_PASSWORD = 'Str0ng!Passw0rd';

describe('Mobile sync-device (e2e - TOR §6.4)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let secret: string;
  let issuer: string;
  let audience: string;

  const mockMessaging = {
    send: jest.fn().mockResolvedValue('mock-msg-id'),
    subscribeToTopic: jest
      .fn()
      .mockResolvedValue({ successCount: 1, failureCount: 0 }),
    unsubscribeFromTopic: jest
      .fn()
      .mockResolvedValue({ successCount: 1, failureCount: 0 }),
  };

  const http = () => request(app.getHttpServer());

  const signEmployeeToken = (
    claims: Record<string, unknown> = {},
    options: {
      secret?: string;
      issuer?: string;
      audience?: string;
      expiresIn?: number;
    } = {},
  ) =>
    new JwtService().sign(
      {
        employeeId: 'EDL-0789',
        fullName: 'Somxay Phonepaseuth',
        department: 'Information Technology',
        branch: 'HQ Vientiane',
        ...claims,
      },
      {
        secret: options.secret ?? secret,
        algorithm: 'HS256',
        issuer: options.issuer ?? issuer,
        audience: options.audience ?? audience,
        expiresIn: options.expiresIn ?? 60,
      },
    );

  const sync = (token: string, body: Record<string, unknown>) =>
    http()
      .post(SYNC_DEVICE_ROUTE)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp({
      overrideProviders: [
        {
          token: FcmMessagingService,
          useValue: mockMessaging,
        },
      ],
    }));

    const config = app.get(ConfigService);
    secret = config.getOrThrow<string>('EDL_CORE_JWT_SECRET');
    issuer = config.getOrThrow<string>('EDL_CORE_JWT_ISSUER');
    audience = config.get<string>('EDL_CORE_JWT_AUDIENCE') ?? 'edms';
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    await resetDb(prisma);
  });

  it('first sync: registers device token, defaults platform to ANDROID, and subscribes to FCM topic', async () => {
    const token = signEmployeeToken();
    const res = await sync(token, {
      fcmToken: 'fcm-token-first-sync',
    }).expect(200);

    const body = res.body as {
      success: boolean;
      data: { id: string; platform: string };
    };
    expect(body.success).toBe(true);
    expect(body.data.platform).toBe('ANDROID');
    expect(body.data.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );

    // Verify FCM messaging behavior
    expect(mockMessaging.subscribeToTopic).toHaveBeenCalledTimes(1);
    expect(mockMessaging.subscribeToTopic).toHaveBeenCalledWith(
      'fcm-token-first-sync',
      BROADCAST_TOPIC,
    );
    expect(mockMessaging.unsubscribeFromTopic).not.toHaveBeenCalled();

    // Verify DB state
    const employee = await prisma.employee.findUnique({
      where: { id: body.data.id },
    });
    expect(employee).not.toBeNull();
    expect(employee?.fcmToken).toBe('fcm-token-first-sync');
    expect(employee?.platform).toBe(DeviceType.ANDROID);
    expect(employee?.isActive).toBe(true);
  });

  it('changed token: unsubscribes old token from topic, updates platform, and subscribes new token', async () => {
    const token = signEmployeeToken();

    // 1. Initial sync with Android
    const firstRes = await sync(token, {
      fcmToken: 'fcm-token-initial',
      platform: 'ANDROID',
    }).expect(200);
    const employeeId = (firstRes.body as { data: { id: string } }).data.id;

    mockMessaging.subscribeToTopic.mockClear();
    mockMessaging.unsubscribeFromTopic.mockClear();

    // 2. Second sync with new token and iOS platform
    const secondRes = await sync(token, {
      fcmToken: 'fcm-token-updated-ios',
      platform: 'IOS',
    }).expect(200);

    const secondBody = secondRes.body as {
      success: boolean;
      data: { id: string; platform: string };
    };
    expect(secondBody.data.id).toBe(employeeId);
    expect(secondBody.data.platform).toBe('IOS');

    // Unsubscribes old token, subscribes new token
    expect(mockMessaging.unsubscribeFromTopic).toHaveBeenCalledTimes(1);
    expect(mockMessaging.unsubscribeFromTopic).toHaveBeenCalledWith(
      'fcm-token-initial',
      BROADCAST_TOPIC,
    );
    expect(mockMessaging.subscribeToTopic).toHaveBeenCalledTimes(1);
    expect(mockMessaging.subscribeToTopic).toHaveBeenCalledWith(
      'fcm-token-updated-ios',
      BROADCAST_TOPIC,
    );

    // Verify DB update
    const updated = await prisma.employee.findUnique({
      where: { id: employeeId },
    });
    expect(updated?.fcmToken).toBe('fcm-token-updated-ios');
    expect(updated?.platform).toBe(DeviceType.IOS);
  });

  it('identical token: does not call unsubscribeFromTopic', async () => {
    const token = signEmployeeToken();

    // 1. Initial sync
    await sync(token, {
      fcmToken: 'fcm-token-stable',
      platform: 'ANDROID',
    }).expect(200);

    mockMessaging.subscribeToTopic.mockClear();
    mockMessaging.unsubscribeFromTopic.mockClear();

    // 2. Sync again with same token
    await sync(token, {
      fcmToken: 'fcm-token-stable',
      platform: 'ANDROID',
    }).expect(200);

    expect(mockMessaging.unsubscribeFromTopic).not.toHaveBeenCalled();
    expect(mockMessaging.subscribeToTopic).toHaveBeenCalledTimes(1);
    expect(mockMessaging.subscribeToTopic).toHaveBeenCalledWith(
      'fcm-token-stable',
      BROADCAST_TOPIC,
    );
  });

  it('anti-spoofing: rejects request body containing employeeId, id, or other forbidden fields', async () => {
    const token = signEmployeeToken();

    // Attempting to spoof employeeId in body
    const res1 = await sync(token, {
      fcmToken: 'fcm-token-spoof',
      employeeId: 'EDL-0001',
    }).expect(400);

    expect((res1.body as { message: string[] }).message).toContain(
      'property employeeId should not exist',
    );

    // Attempting to spoof id in body
    const res2 = await sync(token, {
      fcmToken: 'fcm-token-spoof',
      id: 'd3b07384-d113-4944-9c8e-aa1234567890',
    }).expect(400);

    expect((res2.body as { message: string[] }).message).toContain(
      'property id should not exist',
    );
  });

  it('validation: rejects missing or empty fcmToken and invalid platform', async () => {
    const token = signEmployeeToken();

    // Empty fcmToken
    await sync(token, { fcmToken: '' }).expect(400);

    // Non-string fcmToken
    await sync(token, { fcmToken: 12345 }).expect(400);

    // Invalid platform
    await sync(token, {
      fcmToken: 'valid-token',
      platform: 'WINDOWS',
    }).expect(400);
  });

  it('token isolation: rejects EDMS Admin access tokens with 401', async () => {
    const passwordHash = await argon2.hash(ADMIN_PASSWORD, {
      type: argon2.argon2id,
    });
    await prisma.adminUser.create({
      data: {
        username: 'admin_sync_test',
        email: 'admin_sync@example.com',
        fullName: 'Admin User',
        role: AdminRole.ADMIN,
        passwordHash,
      },
    });

    const loginRes = await http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '10.99.1.1')
      .send({ username: 'admin_sync_test', password: ADMIN_PASSWORD })
      .expect(200);

    const adminToken = (loginRes.body as { data: { accessToken: string } }).data
      .accessToken;

    await sync(adminToken, { fcmToken: 'admin-fcm-token' }).expect(401);
  });

  it('rejects unauthenticated requests with 401', async () => {
    await http()
      .post(SYNC_DEVICE_ROUTE)
      .send({ fcmToken: 'unauth-token' })
      .expect(401);
  });

  it('rejects deactivated employees with 401', async () => {
    const token = signEmployeeToken({ employeeId: 'EDL-DEACTIVATED' });

    // Initial sync activates / JIT creates
    const res = await sync(token, { fcmToken: 'deact-token' }).expect(200);
    const id = (res.body as { data: { id: string } }).data.id;

    // Deactivate employee
    await prisma.employee.update({
      where: { id },
      data: { isActive: false },
    });

    // Next sync should be rejected by EmployeeJwtGuard
    await sync(token, { fcmToken: 'deact-token-2' }).expect(401);
  });
});
