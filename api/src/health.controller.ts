import { Controller, Get, Inject } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { Public } from './common/auth/decorators';
import { DB } from './common/db.module';
import { Db } from './db/client';

@Public()
@Controller('health')
export class HealthController {
  constructor(@Inject(DB) private readonly db: Db) {}
  @Get() async check() {
    await this.db.execute(sql`select 1`);
    return { ok: true };
  }
}
