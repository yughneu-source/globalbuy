import { Global, Module } from '@nestjs/common';
import { AuditLogsService } from './audit-logs.service';
import { SettingsService } from './settings.service';
import { SystemController } from './system.controller';

@Global()
@Module({ controllers: [SystemController], providers: [SettingsService, AuditLogsService], exports: [SettingsService] })
export class SystemModule {}
