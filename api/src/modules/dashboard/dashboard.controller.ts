import { Controller, Get } from '@nestjs/common';
import { DashboardService } from './dashboard.service';

/** 工作台：所有已登录员工可看 */
@Controller('admin/dashboard')
export class DashboardController {
  constructor(private readonly svc: DashboardService) {}
  @Get() summary() { return this.svc.summary(); }
  @Get('todo') todo() { return this.svc.todo(); }
}
