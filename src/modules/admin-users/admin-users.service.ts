import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { escapeLike } from '../../common/utils/like-escape';
import { paginated } from '../../common/utils/pagination';
import type { PaginatedResponse } from '../../common/utils/pagination';
import type { RequestMeta } from '../../common/utils/request-meta';
import { AdminRole, Prisma } from '../../generated/prisma/client';
import { AuditAction } from '../audit/audit-action';
import { AuditService } from '../audit/audit.service';
import { RefreshTokenService } from '../auth/refresh-token.service';
import { PrismaService } from '../prisma/prisma.service';
import { AdminUserView, toAdminUserView } from './admin-user.view';
import { CreateAdminUserDto } from './dto/create-admin-user.dto';
import { ListAdminUsersQueryDto } from './dto/list-admin-users-query.dto';
import { UpdateAdminUserDto } from './dto/update-admin-user.dto';
import { wouldLeaveNoActiveAdmin } from './last-admin.rule';

/** Row returned by the locking query in `applyUpdate`. */
interface LockedAdminRow {
  id: string;
  email: string;
  fullName: string;
  role: AdminRole;
  isActive: boolean;
}

type UpdatableField = 'email' | 'fullName' | 'role' | 'isActive';
const UPDATABLE_FIELDS: readonly UpdatableField[] = [
  'email',
  'fullName',
  'role',
  'isActive',
];

@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly audit: AuditService,
  ) {}

  async list(
    query: ListAdminUsersQueryDto,
  ): Promise<PaginatedResponse<AdminUserView>> {
    const { page, limit, role, isActive } = query;
    // Prisma does not escape LIKE wildcards in `contains`: do it here so
    // that `%` and `_` in the search text match literally.
    const trimmed = query.search?.trim();
    const search = trimmed ? escapeLike(trimmed) : undefined;
    const where: Prisma.AdminUserWhereInput = {
      ...(role !== undefined && { role }),
      ...(isActive !== undefined && { isActive }),
      ...(search && {
        OR: [
          { username: { contains: search, mode: 'insensitive' } },
          { fullName: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
        ],
      }),
    };
    const [total, users] = await Promise.all([
      this.prisma.adminUser.count({ where }),
      this.prisma.adminUser.findMany({
        where,
        // `id` breaks createdAt ties so pages never overlap.
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return paginated(users.map(toAdminUserView), total, page, limit);
  }

  async findOne(id: string): Promise<AdminUserView> {
    const user = await this.prisma.adminUser.findUnique({ where: { id } });
    if (!user) {
      throw new NotFoundException('Admin user not found');
    }
    return toAdminUserView(user);
  }

  async create(
    dto: CreateAdminUserDto,
    actorId: string,
    meta: RequestMeta,
  ): Promise<AdminUserView> {
    const username = dto.username.toLowerCase();
    const email = dto.email.trim().toLowerCase();
    const role = dto.role ?? AdminRole.OFFICER;
    const passwordHash = await argon2.hash(dto.password, {
      type: argon2.argon2id,
    });

    let user;
    try {
      user = await this.prisma.adminUser.create({
        data: {
          username,
          email,
          fullName: dto.fullName.trim(),
          role,
          passwordHash,
        },
      });
    } catch (error) {
      throw this.mapUniqueViolation(error, { username, email });
    }

    await this.audit.logAndWait({
      action: AuditAction.USER_CREATE,
      adminId: actorId,
      details: { userId: user.id, username: user.username, role: user.role },
      ...meta,
    });
    return toAdminUserView(user);
  }

  async update(
    id: string,
    dto: UpdateAdminUserDto,
    actorId: string,
    meta: RequestMeta,
  ): Promise<AdminUserView> {
    if (id === actorId && dto.isActive === false) {
      throw new ConflictException('You cannot deactivate your own account');
    }

    let outcome;
    try {
      outcome = await this.prisma.$transaction((tx) =>
        this.applyUpdate(tx, id, dto),
      );
    } catch (error) {
      throw this.mapUniqueViolation(error, { email: dto.email });
    }
    const { user, before, after } = outcome;

    if (Object.keys(after).length === 0) {
      return toAdminUserView(user); // nothing changed: no audit, no revocation
    }

    await this.audit.logAndWait({
      action: AuditAction.USER_UPDATE,
      adminId: actorId,
      details: { userId: id, before, after },
      ...meta,
    });
    return toAdminUserView(user);
  }

  async resetPassword(
    id: string,
    newPassword: string,
    actorId: string,
    meta: RequestMeta,
  ): Promise<void> {
    const passwordHash = await argon2.hash(newPassword, {
      type: argon2.argon2id,
    });
    try {
      // Update and revocation commit together or not at all.
      await this.prisma.$transaction(async (tx) => {
        await tx.adminUser.update({ where: { id }, data: { passwordHash } });
        await this.refreshTokens.revokeAllForAdmin(id, tx);
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException('Admin user not found');
      }
      throw error;
    }
    await this.audit.logAndWait({
      action: AuditAction.USER_UPDATE,
      adminId: actorId,
      details: { userId: id, passwordReset: true },
      ...meta,
    });
  }

  /**
   * Runs inside a transaction. Last-admin protection: the target row and
   * every active ADMIN row are locked with `SELECT ... FOR UPDATE` (ordered
   * by id, so concurrent updates lock in the same order and cannot
   * deadlock). Two concurrent demotions of the last two admins therefore
   * serialise: the second one re-evaluates the locked set after the first
   * committed and is rejected. This works under the default READ COMMITTED
   * isolation, so no serialization-failure retry loop is needed (which
   * SERIALIZABLE would require).
   */
  private async applyUpdate(
    tx: Prisma.TransactionClient,
    id: string,
    dto: UpdateAdminUserDto,
  ) {
    const rows = await tx.$queryRaw<LockedAdminRow[]>`
      SELECT id::text AS id,
             email,
             full_name AS "fullName",
             role::text AS role,
             is_active AS "isActive"
      FROM admin_users
      WHERE (role::text = 'ADMIN' AND is_active) OR id = ${id}::uuid
      ORDER BY id
      FOR UPDATE`;
    const target = rows.find((row) => row.id === id);
    if (!target) {
      throw new NotFoundException('Admin user not found');
    }

    const requested: Partial<Pick<AdminUserView, UpdatableField>> = {
      ...(dto.email !== undefined && { email: dto.email.trim().toLowerCase() }),
      ...(dto.fullName !== undefined && { fullName: dto.fullName.trim() }),
      ...(dto.role !== undefined && { role: dto.role }),
      ...(dto.isActive !== undefined && { isActive: dto.isActive }),
    };
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const field of UPDATABLE_FIELDS) {
      if (
        requested[field] !== undefined &&
        requested[field] !== target[field]
      ) {
        before[field] = target[field];
        after[field] = requested[field];
      }
    }

    if (Object.keys(after).length === 0) {
      const user = await tx.adminUser.findUniqueOrThrow({ where: { id } });
      return { user, before, after };
    }

    const activeAdminIds = rows
      .filter((row) => row.role === AdminRole.ADMIN && row.isActive)
      .map((row) => row.id);
    if (
      wouldLeaveNoActiveAdmin(activeAdminIds, target, {
        role: requested.role ?? target.role,
        isActive: requested.isActive ?? target.isActive,
      })
    ) {
      throw new ConflictException(
        'This change would leave the system without an active ADMIN',
      );
    }

    const user = await tx.adminUser.update({ where: { id }, data: after });

    // Same transaction as the update, so a failed revocation rolls the change
    // back instead of leaving a deactivated/demoted user with live sessions.
    // Deactivation must kill sessions, a role change forces a re-login. (The
    // access token is already dead for a deactivated user: the admin-jwt
    // strategy re-reads isActive/role on every request.)
    if (
      (after.isActive === false && before.isActive === true) ||
      after.role !== undefined
    ) {
      await this.refreshTokens.revokeAllForAdmin(id, tx);
    }
    return { user, before, after };
  }

  private mapUniqueViolation(
    error: unknown,
    values: { username?: string; email?: string },
  ): unknown {
    if (!(
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )) {
      return error;
    }
    // The shape of `meta.target` differs between engines/adapters, so look
    // at the whole meta payload.
    const detail = JSON.stringify(error.meta ?? {}).toLowerCase();
    if (values.username !== undefined && detail.includes('username')) {
      return new ConflictException(
        `Username "${values.username}" is already taken`,
      );
    }
    if (values.email !== undefined && detail.includes('email')) {
      return new ConflictException('Email is already in use');
    }
    return new ConflictException('Username or email is already in use');
  }
}
