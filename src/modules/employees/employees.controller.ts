import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { EmployeeJwtGuard } from '../../common/guards/employee-jwt.guard';
import type { AuthenticatedEmployee } from '../auth/strategies/employee-jwt.strategy';
import { SyncDeviceDto } from './dto/sync-device.dto';
import { EmployeesService, SyncDeviceResult } from './employees.service';

@ApiTags('mobile')
@ApiBearerAuth('employee')
@Controller('api/v1/mobile')
@UseGuards(EmployeeJwtGuard)
export class EmployeesController {
  constructor(private readonly employeesService: EmployeesService) {}

  @Post('sync-device')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Register or update active mobile device & FCM token',
  })
  @ApiOkResponse({
    description: 'Device synchronized successfully',
  })
  @ApiUnauthorizedResponse({
    description: 'Invalid, expired, or missing employee JWT',
  })
  @ApiBadRequestResponse({
    description:
      'Validation error (e.g. empty fcmToken, invalid platform, extra body fields)',
  })
  syncDevice(
    @CurrentUser() employee: AuthenticatedEmployee,
    @Body() dto: SyncDeviceDto,
  ): Promise<SyncDeviceResult> {
    return this.employeesService.syncDevice(employee, dto);
  }
}
