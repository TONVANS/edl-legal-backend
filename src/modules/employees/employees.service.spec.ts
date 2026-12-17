import { DeviceType } from '../../generated/prisma/client';
import { FcmMessagingService } from '../notifications/fcm-messaging.service';
import { BROADCAST_TOPIC } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { EmployeesService } from './employees.service';

interface EmployeeRow {
  id: string;
  employeeId: string;
  fullName: string;
  department: string | null;
  branch: string | null;
  email: string | null;
  phone: string | null;
  fcmToken: string | null;
  platform: DeviceType;
  isActive: boolean;
}

const row = (overrides: Partial<EmployeeRow> = {}): EmployeeRow => ({
  id: '11111111-1111-4111-8111-111111111111',
  employeeId: 'EDL-0001',
  fullName: 'Test Employee',
  department: 'HR',
  branch: 'HQ',
  email: null,
  phone: null,
  fcmToken: null,
  platform: DeviceType.ANDROID,
  isActive: true,
  ...overrides,
});

describe('EmployeesService', () => {
  let findUnique: jest.Mock;
  let upsert: jest.Mock;
  let update: jest.Mock;
  let subscribeToTopic: jest.Mock;
  let unsubscribeFromTopic: jest.Mock;
  let service: EmployeesService;

  beforeEach(() => {
    findUnique = jest.fn();
    upsert = jest.fn((args: { create: object }) =>
      Promise.resolve({ ...row(), ...args.create }),
    );
    update = jest.fn((args: { data: object }) =>
      Promise.resolve({ ...row(), ...args.data }),
    );
    subscribeToTopic = jest
      .fn()
      .mockResolvedValue({ successCount: 1, failureCount: 0 });
    unsubscribeFromTopic = jest
      .fn()
      .mockResolvedValue({ successCount: 1, failureCount: 0 });

    const prisma = {
      employee: { findUnique, upsert, update },
    } as unknown as PrismaService;
    const messaging = {
      subscribeToTopic,
      unsubscribeFromTopic,
    } as unknown as FcmMessagingService;

    service = new EmployeesService(prisma, messaging);
  });

  describe('resolveFromClaims', () => {
    it('creates the employee on first contact (race-safe upsert on employeeId)', async () => {
      findUnique.mockResolvedValue(null);

      const result = await service.resolveFromClaims({
        employeeId: 'EDL-0001',
        fullName: 'Test Employee',
        department: 'HR',
        branch: 'HQ',
        email: 'a@edl.example',
      });

      expect(upsert).toHaveBeenCalledTimes(1);
      const [[args]] = upsert.mock.calls as [
        [{ where: object; create: object }],
      ];
      expect(args.where).toEqual({ employeeId: 'EDL-0001' });
      expect(args.create).toEqual({
        employeeId: 'EDL-0001',
        fullName: 'Test Employee',
        department: 'HR',
        branch: 'HQ',
        email: 'a@edl.example',
        phone: undefined,
      });
      expect(update).not.toHaveBeenCalled();
      expect(result.employeeId).toBe('EDL-0001');
    });

    it('does not write when nothing changed', async () => {
      const existing = row();
      findUnique.mockResolvedValue(existing);

      const result = await service.resolveFromClaims({
        employeeId: 'EDL-0001',
        fullName: 'Test Employee',
        department: 'HR',
        branch: 'HQ',
      });

      expect(result).toBe(existing);
      expect(upsert).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    });

    it('does not write when email/phone claims are absent', async () => {
      findUnique.mockResolvedValue(row({ email: 'old@x', phone: '1' }));

      await service.resolveFromClaims({
        employeeId: 'EDL-0001',
        fullName: 'Test Employee',
        department: 'HR',
        branch: 'HQ',
      });

      expect(update).not.toHaveBeenCalled();
    });

    it('updates fullName/department/branch when they changed', async () => {
      findUnique.mockResolvedValue(row());

      const result = await service.resolveFromClaims({
        employeeId: 'EDL-0001',
        fullName: 'Renamed Employee',
        department: 'Legal',
        branch: 'HQ',
      });

      expect(update).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledWith({
        where: { id: row().id },
        data: {
          fullName: 'Renamed Employee',
          department: 'Legal',
          branch: 'HQ',
        },
      });
      expect(result.department).toBe('Legal');
    });

    it('updates email and phone when the claims carry changed values', async () => {
      findUnique.mockResolvedValue(row({ email: 'old@x', phone: null }));

      await service.resolveFromClaims({
        employeeId: 'EDL-0001',
        fullName: 'Test Employee',
        department: 'HR',
        branch: 'HQ',
        email: 'new@x',
        phone: '020 5555 1234',
      });

      expect(update).toHaveBeenCalledWith({
        where: { id: row().id },
        data: {
          fullName: 'Test Employee',
          department: 'HR',
          branch: 'HQ',
          email: 'new@x',
          phone: '020 5555 1234',
        },
      });
    });

    it('clears department/branch when the token no longer carries them', async () => {
      findUnique.mockResolvedValue(row());

      await service.resolveFromClaims({
        employeeId: 'EDL-0001',
        fullName: 'Test Employee',
      });

      expect(update).toHaveBeenCalledWith({
        where: { id: row().id },
        data: { fullName: 'Test Employee', department: null, branch: null },
      });
    });
  });

  describe('syncDevice', () => {
    it('registers token on first sync, sets default platform ANDROID, and subscribes to topic', async () => {
      findUnique.mockResolvedValue(row({ fcmToken: null }));
      update.mockResolvedValue({ id: row().id, platform: DeviceType.ANDROID });

      const result = await service.syncDevice(
        { id: row().id, employeeId: 'EDL-0001' },
        { fcmToken: 'new-token-123' },
      );

      expect(findUnique).toHaveBeenCalledWith({
        where: { id: row().id },
        select: { fcmToken: true },
      });
      expect(update).toHaveBeenCalledWith({
        where: { id: row().id },
        data: {
          fcmToken: 'new-token-123',
          platform: DeviceType.ANDROID,
          isActive: true,
        },
        select: { id: true, platform: true },
      });
      expect(unsubscribeFromTopic).not.toHaveBeenCalled();
      expect(subscribeToTopic).toHaveBeenCalledWith(
        'new-token-123',
        BROADCAST_TOPIC,
      );
      expect(result).toEqual({ id: row().id, platform: DeviceType.ANDROID });
    });

    it('unsubscribes previous token if it differed and subscribes new token', async () => {
      findUnique.mockResolvedValue(row({ fcmToken: 'old-token-999' }));
      update.mockResolvedValue({ id: row().id, platform: DeviceType.IOS });

      const result = await service.syncDevice(
        { id: row().id },
        { fcmToken: 'new-token-123', platform: DeviceType.IOS },
      );

      expect(update).toHaveBeenCalledWith({
        where: { id: row().id },
        data: {
          fcmToken: 'new-token-123',
          platform: DeviceType.IOS,
          isActive: true,
        },
        select: { id: true, platform: true },
      });
      expect(unsubscribeFromTopic).toHaveBeenCalledWith(
        'old-token-999',
        BROADCAST_TOPIC,
      );
      expect(subscribeToTopic).toHaveBeenCalledWith(
        'new-token-123',
        BROADCAST_TOPIC,
      );
      expect(result).toEqual({ id: row().id, platform: DeviceType.IOS });
    });

    it('does not unsubscribe if previous token is identical', async () => {
      findUnique.mockResolvedValue(row({ fcmToken: 'identical-token' }));
      update.mockResolvedValue({ id: row().id, platform: DeviceType.ANDROID });

      await service.syncDevice(
        { id: row().id },
        { fcmToken: 'identical-token' },
      );

      expect(unsubscribeFromTopic).not.toHaveBeenCalled();
      expect(subscribeToTopic).toHaveBeenCalledWith(
        'identical-token',
        BROADCAST_TOPIC,
      );
    });

    it('catches unsubscribe error (best effort) and still subscribes new token', async () => {
      findUnique.mockResolvedValue(row({ fcmToken: 'stale-token' }));
      unsubscribeFromTopic.mockRejectedValue(new Error('FCM token not found'));
      update.mockResolvedValue({ id: row().id, platform: DeviceType.ANDROID });

      const result = await service.syncDevice(
        { id: row().id },
        { fcmToken: 'new-token-456' },
      );

      expect(unsubscribeFromTopic).toHaveBeenCalledWith(
        'stale-token',
        BROADCAST_TOPIC,
      );
      expect(subscribeToTopic).toHaveBeenCalledWith(
        'new-token-456',
        BROADCAST_TOPIC,
      );
      expect(result).toEqual({ id: row().id, platform: DeviceType.ANDROID });
    });

    it('logs an error when subscribeToTopic reports failureCount > 0', async () => {
      findUnique.mockResolvedValue(row({ fcmToken: null }));
      update.mockResolvedValue({ id: row().id, platform: DeviceType.ANDROID });
      subscribeToTopic.mockResolvedValue({
        successCount: 0,
        failureCount: 1,
        errors: [
          {
            index: 0,
            error: {
              code: 'messaging/mismatched-credential',
              message: 'SenderId mismatch',
            },
          },
        ],
      });

      const errorSpy = jest
        .spyOn(
          (service as unknown as { logger: { error: jest.Mock } }).logger,
          'error',
        )
        .mockImplementation();

      const result = await service.syncDevice(
        { id: row().id },
        { fcmToken: 'wrong-project-token' },
      );

      expect(result).toEqual({ id: row().id, platform: DeviceType.ANDROID });
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('messaging/mismatched-credential'),
      );
      errorSpy.mockRestore();
    });
  });
});
