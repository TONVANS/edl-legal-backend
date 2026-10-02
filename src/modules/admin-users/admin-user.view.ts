import { ApiProperty } from '@nestjs/swagger';
import { AdminRole, AdminUser } from '../../generated/prisma/client';

/** Public representation of an admin user: never includes `passwordHash`. */
export class AdminUserView {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty()
  username!: string;
  @ApiProperty()
  email!: string;
  @ApiProperty()
  fullName!: string;
  @ApiProperty({ enum: AdminRole })
  role!: AdminRole;
  @ApiProperty()
  isActive!: boolean;
  @ApiProperty()
  createdAt!: Date;
  @ApiProperty()
  updatedAt!: Date;
}

export function toAdminUserView(user: AdminUser): AdminUserView {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    isActive: user.isActive,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
