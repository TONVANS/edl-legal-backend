import { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { TransformInterceptor } from './transform.interceptor';

describe('TransformInterceptor', () => {
  const interceptor = new TransformInterceptor();
  const context = {} as ExecutionContext;

  const run = (value: unknown): Promise<unknown> => {
    const next: CallHandler = { handle: () => of(value) };
    return lastValueFrom(interceptor.intercept(context, next));
  };

  it('wraps a plain value in the success envelope', async () => {
    await expect(run({ id: 1 })).resolves.toEqual({
      success: true,
      data: { id: 1 },
    });
  });

  it('wraps null and primitives', async () => {
    await expect(run(null)).resolves.toEqual({ success: true, data: null });
    await expect(run('ok')).resolves.toEqual({ success: true, data: 'ok' });
  });

  it('passes through results that already carry a boolean success key', async () => {
    const result = { success: true, data: [1, 2], meta: { total: 2 } };
    await expect(run(result)).resolves.toEqual(result);
  });

  it('converts BigInt values inside pass-through results without changing the shape', async () => {
    const result = await run({
      success: true,
      data: [{ id: BigInt(10) }],
      meta: { nextCursor: BigInt('9007199254740993') },
    });
    expect(result).toEqual({
      success: true,
      data: [{ id: '10' }],
      meta: { nextCursor: '9007199254740993' },
    });
  });

  it('wraps objects whose success key is not a boolean', async () => {
    await expect(run({ success: 'yes' })).resolves.toEqual({
      success: true,
      data: { success: 'yes' },
    });
  });

  it('passes through undefined (e.g. @Res() handlers)', async () => {
    await expect(run(undefined)).resolves.toBeUndefined();
  });

  it('converts nested BigInt values to strings', async () => {
    const date = new Date('2026-01-01T00:00:00.000Z');
    const result = await run({
      id: BigInt('9007199254740993'),
      items: [{ logId: BigInt(5) }, 3],
      createdAt: date,
    });
    expect(result).toEqual({
      success: true,
      data: {
        id: '9007199254740993',
        items: [{ logId: '5' }, 3],
        createdAt: date,
      },
    });
    expect((result as { data: { createdAt: Date } }).data.createdAt).toBe(date);
  });

  it('converts a top-level BigInt', async () => {
    await expect(run(BigInt(7))).resolves.toEqual({
      success: true,
      data: '7',
    });
  });
});
