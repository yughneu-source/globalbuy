import { Body, Controller, Delete, Get, Param, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../../common/auth/decorators';
import { ZodPipe } from '../../common/zod.pipe';
import { AuditLogsService } from './audit-logs.service';
import { SettingsService } from './settings.service';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)), '日期无效');

@Controller('admin')
export class SystemController {
  constructor(private readonly settings: SettingsService, private readonly logs: AuditLogsService) {}

  /** 财务可查看（核对授信审批线等），只有超级管理员能改 */
  @Roles('finance')
  @Get('settings') list() { return this.settings.list(); }

  @Roles('super_admin')
  @Put('settings/:key') set(@Param('key') key: string, @Body(new ZodPipe(z.object({ value: z.union([z.number(), z.boolean()]) }))) b: { value: number | boolean }) {
    return this.settings.set(key, b.value);
  }

  @Roles('super_admin')
  @Delete('settings/:key') reset(@Param('key') key: string) { return this.settings.reset(key); }

  @Roles('super_admin', 'finance')
  @Get('audit-logs') auditLogs(@Query() q: Record<string, string>) {
    const f = z.object({
      entity: z.string().max(50).optional(), entityId: z.coerce.number().int().positive().optional(), action: z.string().max(50).optional(),
      actorId: z.coerce.number().int().positive().optional(), from: day.optional(), to: day.optional(),
      page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50),
    }).parse(Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')));
    return this.logs.list(f);
  }

  @Roles('super_admin', 'finance')
  @Get('audit-logs/facets') facets() { return this.logs.facets(); }
}
