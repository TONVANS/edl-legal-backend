import { Injectable, Logger } from '@nestjs/common';
import { DeviceType, Employee } from '../../generated/prisma/client';
import { FcmMessagingService } from '../notifications/fcm-messaging.service';
import { BROADCAST_TOPIC } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SyncDeviceDto } from './dto/sync-device.dto';

export interface EmployeeClaims {
  employeeId: string;
  fullName: string;
  department?: string;
  branch?: string;
  email?: string;
  phone?: string;
}

export interface SyncDeviceResult {
  id: string;
  platform: DeviceType;
}

@Injectable()
export class EmployeesService {
  private readonly logger = new Logger(EmployeesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly messaging: FcmMessagingService,
  ) {}

  /**
   * Called by EmployeeJwtStrategy on every mobile request. Maps the EDL
   * business ID from the verified token to the internal Employee UUID and
   * creates the row just-in-time on first contact (TOR 5.1, 6.4.3).
   */
  async resolveFromClaims(claims: EmployeeClaims): Promise<Employee> {
    const existing = await this.prisma.employee.findUnique({
      where: { employeeId: claims.employeeId },
    });

    if (!existing) {
      // upsert (not create) so two concurrent first requests cannot collide
      // on the unique employee_id: the loser just reads the winner's row.
      return this.prisma.employee.upsert({
        where: { employeeId: claims.employeeId },
        create: {
          employeeId: claims.employeeId,
          fullName: claims.fullName,
          department: claims.department,
          branch: claims.branch,
          email: claims.email,
          phone: claims.phone,
        },
        update: {
          fullName: claims.fullName,
          department: claims.department ?? null,
          branch: claims.branch ?? null,
          email: claims.email,
          phone: claims.phone,
        },
      });
    }

    // Only write when profile claims actually changed (no DB write per request).
    // email/phone are optional claims: an absent claim never erases stored data.
    const emailChanged =
      claims.email !== undefined && claims.email !== existing.email;
    const phoneChanged =
      claims.phone !== undefined && claims.phone !== existing.phone;
    const changed =
      existing.fullName !== claims.fullName ||
      existing.department !== (claims.department ?? null) ||
      existing.branch !== (claims.branch ?? null) ||
      emailChanged ||
      phoneChanged;

    if (!changed) {
      return existing;
    }

    return this.prisma.employee.update({
      where: { id: existing.id },
      data: {
        fullName: claims.fullName,
        department: claims.department ?? null,
        branch: claims.branch ?? null,
        ...(emailChanged ? { email: claims.email } : {}),
        ...(phoneChanged ? { phone: claims.phone } : {}),
      },
    });
  }

  /**
   * Registers or updates active device FCM token for an authenticated employee,
   * subscribing the token to the 'all_employees' broadcast topic and unsubscribing
   * the previous token if it changed (TOR §2.4, §6.4.3).
   */
  async syncDevice(
    employee: { id: string; employeeId?: string },
    dto: SyncDeviceDto,
  ): Promise<SyncDeviceResult> {
    const employeeId = employee.id;
    this.logger.log(`Syncing device for employee internal ID: ${employeeId}`);

    const previous = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { fcmToken: true },
    });

    const platform = dto.platform ?? DeviceType.ANDROID;

    const updated = await this.prisma.employee.update({
      where: { id: employeeId },
      data: {
        fcmToken: dto.fcmToken,
        platform,
        isActive: true,
      },
      select: {
        id: true,
        platform: true,
      },
    });

    if (previous?.fcmToken && previous.fcmToken !== dto.fcmToken) {
      try {
        const unsubRes = await this.messaging.unsubscribeFromTopic(
          previous.fcmToken,
          BROADCAST_TOPIC,
        );
        if (unsubRes && unsubRes.failureCount > 0) {
          const reasons = (unsubRes.errors ?? [])
            .map((e) => `${e.error.code}: ${e.error.message}`)
            .join('; ');
          this.logger.warn(
            `FCM unsubscribeFromTopic('${BROADCAST_TOPIC}') reported failure for employee ${employeeId} (failureCount=${unsubRes.failureCount}): ${reasons || 'unknown error'}`,
          );
        }
      } catch (err: unknown) {
        this.logger.warn(
          `Failed to unsubscribe previous FCM token for employee ${employeeId}: ${(err as Error)?.message}`,
        );
      }
    }

    const subscribeRes = await this.messaging.subscribeToTopic(
      dto.fcmToken,
      BROADCAST_TOPIC,
    );
    if (subscribeRes && subscribeRes.failureCount > 0) {
      const reasons = (subscribeRes.errors ?? [])
        .map((e) => `${e.error.code}: ${e.error.message}`)
        .join('; ');
      this.logger.error(
        `FCM subscribeToTopic('${BROADCAST_TOPIC}') failed for employee ${employeeId} (platform=${platform}, successCount=${subscribeRes.successCount}, failureCount=${subscribeRes.failureCount}): ${reasons || 'unknown error'}`,
      );
    } else {
      this.logger.log(
        `Subscribed employee ${employeeId} (platform=${platform}) to FCM topic '${BROADCAST_TOPIC}' (successCount=${subscribeRes?.successCount ?? 1})`,
      );
    }

    return {
      id: updated.id,
      platform: updated.platform,
    };
  }
}
