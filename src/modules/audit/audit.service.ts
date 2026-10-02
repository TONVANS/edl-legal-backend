import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditAction } from './audit-action';

export interface AuditEntry {
  action: AuditAction;
  /** Exactly one of `adminId` / `employeeId` must be given (DB CHECK). */
  adminId?: string;
  employeeId?: string;
  documentId?: string | null;
  details?: unknown;
  ipAddress?: string;
  userAgent?: string;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  private readonly pending = new Set<Promise<void>>();

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Resolves once every audit write started so far has finished (writes never
   * reject). Lets tests drain fire-and-forget inserts before truncating tables.
   */
  async flush(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.all([...this.pending]);
    }
  }

  /**
   * Fire-and-forget audit write. Throws synchronously only for a programming
   * error (invalid actor); database failures are logged and never propagate.
   */
  log(entry: AuditEntry): void {
    void this.track(this.write(entry));
  }

  /**
   * Like `log` but resolves once the insert has finished (success or logged
   * failure). Still throws synchronously for an invalid actor.
   */
  logAndWait(entry: AuditEntry): Promise<void> {
    return this.write(entry);
  }

  private track(write: Promise<void>): Promise<void> {
    this.pending.add(write);
    void write.finally(() => this.pending.delete(write));
    return write;
  }

  private write(entry: AuditEntry): Promise<void> {
    if (Boolean(entry.adminId) === Boolean(entry.employeeId)) {
      throw new Error(
        `Audit entry "${entry.action}" must have exactly one of adminId / employeeId`,
      );
    }
    const data = {
      action: entry.action,
      adminId: entry.adminId ?? null,
      employeeId: entry.employeeId ?? null,
      documentId: entry.documentId ?? null,
      details: this.serializeDetails(entry.details),
      ipAddress: entry.ipAddress ?? null,
      userAgent: entry.userAgent ?? null,
    };
    return this.prisma.documentLog.create({ data }).then(
      () => undefined,
      (error: unknown) => {
        this.logger.warn(
          `Failed to write audit entry ${entry.action}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      },
    );
  }

  private serializeDetails(details: unknown): string | null {
    if (details === undefined || details === null) {
      return null;
    }
    if (typeof details === 'string') {
      return details;
    }
    try {
      return JSON.stringify(details) ?? null;
    } catch {
      return '[unserializable details]';
    }
  }
}
