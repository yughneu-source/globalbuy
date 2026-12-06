import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../../common/auth/decorators';
import { ReportsService } from './reports.service';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD').refine((s) => !Number.isNaN(Date.parse(s)), '日期无效');

@Controller('admin/reports')
export class ReportsController {
  constructor(private readonly svc: ReportsService) {}

  @Roles('finance')
  @Get('profit') profit(@Query('from') from: string, @Query('to') to: string, @Query('group') group?: string) {
    const q = z.object({ from: day, to: day, group: z.enum(['month', 'brand', 'customer', 'buyer', 'channel']).default('month') })
      .refine((p) => p.from <= p.to, '开始日期不能晚于结束日期').parse({ from, to, group: group || undefined });
    return this.svc.profit(q.from, q.to, q.group);
  }

  @Roles('finance', 'wholesale_manager')
  @Get('ar-aging') arAging() { return this.svc.arAging(); }
}
