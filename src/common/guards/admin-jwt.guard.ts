import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/** Validates EDMS-issued admin tokens (strategy `admin-jwt`). */
@Injectable()
export class AdminJwtGuard extends AuthGuard('admin-jwt') {}
