import { Injectable } from '@nestjs/common';
import { Employee } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface EmployeeClaims {
  employeeId: string;
  fullName: string;
  department?: string;
  branch?: string;
  email?: string;
  phone?: string;
}

@Injectable()
export class EmployeesService {
  constructor(private readonly prisma: PrismaService) {}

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
}
