import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { MobileSessionDto } from './dto/mobile-session.dto';
import {
  MobileAuthService,
  MobileSessionResponse,
} from './mobile-auth.service';

@ApiTags('mobile')
@ApiSecurity('mobile-app-key')
@Controller('api/v1/mobile/auth')
export class MobileAuthController {
  constructor(private readonly mobileAuth: MobileAuthService) {}

  @Post('session')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Issue an employee Bearer JWT using the mobile app key and employee profile',
  })
  @ApiOkResponse({
    description: 'Employee session token issued successfully',
  })
  @ApiBadRequestResponse({
    description:
      'Validation error (e.g. missing employeeId/fullName, whitespace-padded employeeId, unknown fields)',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing/invalid X-App-Key or inactive employee',
  })
  @ApiNotFoundResponse({
    description:
      'Mobile session authentication is disabled (MOBILE_APP_KEY unset)',
  })
  @ApiTooManyRequestsResponse({
    description: 'Rate limit exceeded (30 requests per minute per IP)',
  })
  createSession(
    @Headers('x-app-key') appKey: string | undefined,
    @Body() dto: MobileSessionDto,
  ): Promise<MobileSessionResponse> {
    return this.mobileAuth.createSession(appKey, dto);
  }
}
