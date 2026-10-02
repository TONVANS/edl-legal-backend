import {
  ArgumentsHost,
  BadRequestException,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { HttpExceptionFilter } from './http-exception.filter';

interface MockResponse {
  headersSent: boolean;
  status: jest.Mock;
  json: jest.Mock<void, [Record<string, unknown>]>;
}

function createHost(headersSent = false) {
  const response: MockResponse = {
    headersSent,
    status: jest.fn(),
    json: jest.fn<void, [Record<string, unknown>]>(),
  };
  response.status.mockReturnValue(response);
  const request = { url: '/api/v1/things' };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => request,
    }),
  } as unknown as ArgumentsHost;
  return { host, response };
}

describe('HttpExceptionFilter', () => {
  const filter = new HttpExceptionFilter();
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps the class-validator message array of a BadRequestException', () => {
    const { host, response } = createHost();
    const messages = ['name must be a string', 'age must be a number'];

    filter.catch(
      new BadRequestException({
        message: messages,
        error: 'Bad Request',
        statusCode: 400,
      }),
      host,
    );

    expect(response.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    const body = response.json.mock.calls[0][0];
    expect(body).toMatchObject({
      success: false,
      statusCode: 400,
      message: messages,
      error: 'Bad Request',
      path: '/api/v1/things',
    });
    expect(typeof body.timestamp).toBe('string');
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('uses the status and message of a plain HttpException', () => {
    const { host, response } = createHost();

    filter.catch(new NotFoundException('Document not found'), host);

    expect(response.status).toHaveBeenCalledWith(404);
    expect(response.json.mock.calls[0][0]).toMatchObject({
      success: false,
      statusCode: 404,
      message: 'Document not found',
      error: 'Not Found',
    });
  });

  it('returns a generic 500 for unknown errors and logs the stack', () => {
    const { host, response } = createHost();
    const boom = new Error('secret database detail');

    filter.catch(boom, host);

    expect(response.status).toHaveBeenCalledWith(500);
    const body = response.json.mock.calls[0][0];
    expect(body).toMatchObject({
      success: false,
      statusCode: 500,
      message: 'Internal server error',
      path: '/api/v1/things',
    });
    expect(JSON.stringify(body)).not.toContain('secret database detail');
    expect(errorSpy).toHaveBeenCalledWith(boom.message, boom.stack);
  });

  it('logs HttpExceptions with status >= 500 including stack and cause', () => {
    const { host, response } = createHost();
    const cause = new Error('db down');
    const exception = new ServiceUnavailableException('DB unavailable', {
      cause,
    });

    filter.catch(exception, host);

    expect(response.status).toHaveBeenCalledWith(503);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [message, stack] = errorSpy.mock.calls[0] as [string, string];
    expect(message).toContain('DB unavailable');
    expect(message).toContain('db down');
    expect(stack).toBe(exception.stack);
  });

  it('never throws when the cause is a circular object', () => {
    const { host, response } = createHost();
    const circular: Record<string, unknown> = { name: 'loop' };
    circular.self = circular;
    const exception = new ServiceUnavailableException('DB unavailable', {
      cause: circular,
    });

    expect(() => filter.catch(exception, host)).not.toThrow();

    expect(response.status).toHaveBeenCalledWith(503);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [message] = errorSpy.mock.calls[0] as [string];
    expect(message).toContain('[object Object]');
  });

  it('includes the stack of an Error cause in the log', () => {
    const { host } = createHost();
    const cause = new Error('db down');
    const exception = new ServiceUnavailableException('DB unavailable', {
      cause,
    });

    filter.catch(exception, host);

    const [message] = errorSpy.mock.calls[0] as [string];
    expect(message).toContain(cause.stack);
  });

  it('logs a custom 5xx HttpException exactly once', () => {
    const { host } = createHost();

    filter.catch(new HttpException('bad gateway', 502), host);

    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it('does not log 4xx HttpExceptions', () => {
    const { host } = createHost();

    filter.catch(new NotFoundException('nope'), host);

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('does not write a response when headers were already sent', () => {
    const { host, response } = createHost(true);

    filter.catch(new Error('stream broke'), host);

    expect(response.status).not.toHaveBeenCalled();
    expect(response.json).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
  });
});
