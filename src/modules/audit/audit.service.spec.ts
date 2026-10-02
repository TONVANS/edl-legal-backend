import { Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditAction } from './audit-action';
import { AuditService } from './audit.service';

describe('AuditService', () => {
  const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
  const EMPLOYEE_ID = '22222222-2222-4222-8222-222222222222';
  const DOCUMENT_ID = '33333333-3333-4333-8333-333333333333';

  let create: jest.Mock;
  let service: AuditService;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    create = jest.fn().mockResolvedValue({});
    const prisma = { documentLog: { create } } as unknown as PrismaService;
    service = new AuditService(prisma);
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('inserts an admin entry with null defaults', async () => {
    await service.logAndWait({ action: AuditAction.LOGIN, adminId: ADMIN_ID });

    expect(create).toHaveBeenCalledWith({
      data: {
        action: 'LOGIN',
        adminId: ADMIN_ID,
        employeeId: null,
        documentId: null,
        details: null,
        ipAddress: null,
        userAgent: null,
      },
    });
  });

  it('inserts an employee entry with document, ip and user agent', async () => {
    await service.logAndWait({
      action: AuditAction.VIEW,
      employeeId: EMPLOYEE_ID,
      documentId: DOCUMENT_ID,
      ipAddress: '10.0.0.1',
      userAgent: 'jest',
    });

    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'VIEW',
        employeeId: EMPLOYEE_ID,
        adminId: null,
        documentId: DOCUMENT_ID,
        ipAddress: '10.0.0.1',
        userAgent: 'jest',
      }) as unknown,
    });
  });

  it('JSON-stringifies object details and keeps string details as is', async () => {
    await service.logAndWait({
      action: AuditAction.UPDATE,
      adminId: ADMIN_ID,
      details: { before: { title: 'a' }, after: { title: 'b' } },
    });
    await service.logAndWait({
      action: AuditAction.UPDATE,
      adminId: ADMIN_ID,
      details: 'already text',
    });

    const calls = create.mock.calls as [{ data: { details: string } }][];
    expect(calls[0][0].data.details).toBe(
      '{"before":{"title":"a"},"after":{"title":"b"}}',
    );
    expect(calls[1][0].data.details).toBe('already text');
  });

  it('does not throw for details that cannot be serialized', async () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    await expect(
      service.logAndWait({
        action: AuditAction.UPDATE,
        adminId: ADMIN_ID,
        details: circular,
      }),
    ).resolves.toBeUndefined();

    const calls = create.mock.calls as [{ data: { details: string } }][];
    expect(calls[0][0].data.details).toBe('[unserializable details]');
  });

  it.each([
    ['neither actor', {}],
    ['both actors', { adminId: ADMIN_ID, employeeId: EMPLOYEE_ID }],
  ])('throws synchronously when given %s', (_label, actors) => {
    expect(() => service.log({ action: AuditAction.LOGIN, ...actors })).toThrow(
      /exactly one of adminId \/ employeeId/,
    );
    expect(() =>
      service.logAndWait({ action: AuditAction.LOGIN, ...actors }),
    ).toThrow(/exactly one of adminId \/ employeeId/);
    expect(create).not.toHaveBeenCalled();
  });

  it('log() is fire-and-forget and swallows database errors with a warning', async () => {
    create.mockRejectedValue(new Error('db down'));

    expect(() =>
      service.log({ action: AuditAction.LOGIN, adminId: ADMIN_ID }),
    ).not.toThrow();
    await new Promise((resolve) => setImmediate(resolve));

    expect(create).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(String((warnSpy.mock.calls[0] as unknown[])[0])).toContain(
      'db down',
    );
  });

  it('logAndWait() resolves (not rejects) after a database error', async () => {
    create.mockRejectedValue(new Error('db down'));

    await expect(
      service.logAndWait({ action: AuditAction.LOGIN, adminId: ADMIN_ID }),
    ).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('logAndWait() waits for the insert to finish', async () => {
    let finished = false;
    create.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      finished = true;
    });

    await service.logAndWait({ action: AuditAction.LOGIN, adminId: ADMIN_ID });

    expect(finished).toBe(true);
  });

  it('flush() waits for in-flight fire-and-forget writes', async () => {
    let finished = 0;
    create.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      finished += 1;
    });

    service.log({ action: AuditAction.LOGIN, adminId: ADMIN_ID });
    service.log({ action: AuditAction.VIEW, adminId: ADMIN_ID });
    expect(finished).toBe(0);
    await service.flush();

    expect(finished).toBe(2);
  });

  it('flush() resolves immediately when nothing is pending, even after failures', async () => {
    await expect(service.flush()).resolves.toBeUndefined();

    create.mockRejectedValue(new Error('db down'));
    service.log({ action: AuditAction.LOGIN, adminId: ADMIN_ID });
    await expect(service.flush()).resolves.toBeUndefined();
    await expect(service.flush()).resolves.toBeUndefined();
  });
});
