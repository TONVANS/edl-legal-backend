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
  isActive: true,
  ...overrides,
});

describe('EmployeesService.resolveFromClaims', () => {
  let findUnique: jest.Mock;
  let upsert: jest.Mock;
  let update: jest.Mock;
  let service: EmployeesService;

  beforeEach(() => {
    findUnique = jest.fn();
    upsert = jest.fn((args: { create: object }) =>
      Promise.resolve({ ...row(), ...args.create }),
    );
    update = jest.fn((args: { data: object }) =>
      Promise.resolve({ ...row(), ...args.data }),
    );
    const prisma = {
      employee: { findUnique, upsert, update },
    } as unknown as PrismaService;
    service = new EmployeesService(prisma);
  });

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
    const [[args]] = upsert.mock.calls as [[{ where: object; create: object }]];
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
