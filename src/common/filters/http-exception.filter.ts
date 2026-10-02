import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

interface ErrorBody {
  success: false;
  statusCode: number;
  message: string | string[];
  error?: string;
  path: string;
  timestamp: string;
}

function describeCause(cause: unknown): string | undefined {
  if (cause === undefined || cause === null) {
    return undefined;
  }
  if (cause instanceof Error) {
    return cause.stack ?? cause.message;
  }
  if (typeof cause === 'string') {
    return cause;
  }
  try {
    return JSON.stringify(cause) ?? Object.prototype.toString.call(cause);
  } catch {
    // Circular structures and BigInt values cannot be serialized.
    return Object.prototype.toString.call(cause);
  }
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    if (response.headersSent) {
      // Streaming response already started: nothing more can be written.
      this.logger.error(
        `Error after headers were sent for ${request.url}: ${
          exception instanceof Error ? exception.message : String(exception)
        }`,
        exception instanceof Error ? exception.stack : undefined,
      );
      return;
    }

    const body = this.buildBody(exception, request.url);
    response.status(body.statusCode).json(body);
  }

  private buildBody(exception: unknown, path: string): ErrorBody {
    const timestamp = new Date().toISOString();

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const res = exception.getResponse();
      let message: string | string[] = exception.message;
      let error: string | undefined;

      if (typeof res === 'string') {
        message = res;
      } else if (typeof res === 'object' && res !== null) {
        const payload = res as { message?: string | string[]; error?: string };
        message = payload.message ?? exception.message;
        error = payload.error;
      }

      if (statusCode >= 500) {
        const causeText = describeCause(exception.cause);
        this.logger.error(
          `${statusCode} ${
            Array.isArray(message) ? message.join('; ') : message
          } (${path})${causeText ? ` caused by: ${causeText}` : ''}`,
          exception.stack,
        );
      }

      return { success: false, statusCode, message, error, path, timestamp };
    }

    this.logger.error(
      exception instanceof Error ? exception.message : String(exception),
      exception instanceof Error ? exception.stack : undefined,
    );

    return {
      success: false,
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
      error: 'Internal Server Error',
      path,
      timestamp,
    };
  }
}
