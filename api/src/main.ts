import 'reflect-metadata';
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { loadConfig } from './common/config';

async function bootstrap() {
  const cfg = loadConfig();
  const app = await NestFactory.create(AppModule.forRoot(cfg));
  app.setGlobalPrefix('api', { exclude: ['health'] });
  app.enableShutdownHooks();
  await app.listen(cfg.port);
  console.log(`GlobalBuy API listening on :${cfg.port}`);
}
bootstrap();
