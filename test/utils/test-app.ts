import { Type } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { AuditService } from '../../src/modules/audit/audit.service';
import { PrismaService } from '../../src/modules/prisma/prisma.service';
import { registerAuditFlush } from './reset-db';

export interface TestApp {
  app: NestExpressApplication;
  prisma: PrismaService;
  audit: AuditService;
}

export interface TestAppOptions {
  /** Test-only controllers registered next to the real application. */
  controllers?: Type<unknown>[];
  overrideProviders?: { token: unknown; useValue: unknown }[];
}

/** Builds the full Nest app (same setup as main.ts) for e2e tests. */
export async function createTestApp(
  options: TestAppOptions = {},
): Promise<TestApp> {
  const builder = Test.createTestingModule({
    imports: [AppModule],
    controllers: options.controllers ?? [],
  });

  for (const { token, useValue } of options.overrideProviders ?? []) {
    builder.overrideProvider(token).useValue(useValue);
  }

  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();

  const prisma = app.get(PrismaService);
  const audit = app.get(AuditService);
  registerAuditFlush(prisma, () => audit.flush());

  const originalClose = app.close.bind(app);
  app.close = async () => {
    await audit.flush();
    return originalClose();
  };

  return { app, prisma, audit };
}
