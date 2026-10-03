import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import appConfig from './config/app.config';
import { AppThrottlerModule } from './config/throttler.config';
import { validationSchema } from './config/validation.schema';
import { AdminUsersModule } from './modules/admin-users/admin-users.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { BookmarksModule } from './modules/bookmarks/bookmarks.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { EmployeesModule } from './modules/employees/employees.module';
import { HealthModule } from './modules/health/health.module';
import { MobileModule } from './modules/mobile/mobile.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PrismaModule } from './modules/prisma/prisma.module';
import { StorageModule } from './modules/storage/storage.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig],
      envFilePath: process.env.NODE_ENV === 'test' ? '.env.test' : '.env',
      validationSchema,
    }),
    AppThrottlerModule,
    PrismaModule,
    AuditModule,
    StorageModule,
    AuthModule,
    AdminUsersModule,
    CategoriesModule,
    DocumentsModule,
    NotificationsModule,
    EmployeesModule,
    MobileModule,
    BookmarksModule,
    HealthModule,
  ],
})
export class AppModule {}
