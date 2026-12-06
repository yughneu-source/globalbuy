import 'reflect-metadata';
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { loadConfig } from './common/config';

async function bootstrap() {
  const cfg = loadConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(cfg));
  app.useBodyParser('json', { limit: '5mb' });   // 批量导入一次最多 2000 行
  app.setGlobalPrefix('api', { exclude: ['health'] });
  app.enableShutdownHooks();
  await app.listen(cfg.port);
  console.log(`GlobalBuy API listening on :${cfg.port}`);
}
bootstrap();
