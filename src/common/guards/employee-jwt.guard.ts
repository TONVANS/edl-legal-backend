import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/** Validates federated EDL Core employee tokens (strategy `employee-jwt`). */
@Injectable()
export class EmployeeJwtGuard extends AuthGuard('employee-jwt') {}
