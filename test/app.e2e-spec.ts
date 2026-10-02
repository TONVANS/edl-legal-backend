import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';

describe('App (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/health returns the success envelope', async () => {
    const res = await request(app.getHttpServer() as App)
      .get('/api/v1/health')
      .expect(200);
    expect(res.body).toEqual({
      success: true,
      data: { status: 'ok', db: 'up' },
    });
  });

  it('GET unknown route returns the error envelope', async () => {
    const res = await request(app.getHttpServer() as App)
      .get('/api/v1/nope')
      .expect(404);
    expect(res.body).toMatchObject({
      success: false,
      statusCode: 404,
      path: '/api/v1/nope',
    });
  });

  it('sets security headers via helmet', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});
