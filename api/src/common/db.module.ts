import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { createDb, Db } from '../db/client';
import { APP_CONFIG, AppConfig } from './config';

export const DB = Symbol('DB');
const DB_HANDLE = Symbol('DB_HANDLE');
type Handle = ReturnType<typeof createDb>;

@Global()
@Module({
  providers: [
    { provide: DB_HANDLE, inject: [APP_CONFIG], useFactory: (cfg: AppConfig): Handle => createDb(cfg.databaseUrl) },
    { provide: DB, inject: [DB_HANDLE], useFactory: (h: Handle): Db => h.db },
  ],
  exports: [DB],
})
export class DbModule implements OnApplicationShutdown {
  constructor(@Inject(DB_HANDLE) private readonly handle: Handle) {}
  async onApplicationShutdown() { await this.handle.pool.end(); }
}
