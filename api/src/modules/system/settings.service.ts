/**
 * 系统参数：业务参数的默认值来自环境变量，超级管理员可在后台修改。
 * 修改后的值存在 system_settings 表，启动和修改时写回共享的配置对象，各模块下一次读取即生效。
 * （多实例部署时其他实例在重启或下一次刷新前仍用旧值，见 refresh()）
 */
import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { audit } from '../../common/audit';
import { APP_CONFIG, AppConfig } from '../../common/config';
import { DB } from '../../common/db.module';
import { contextUser } from '../../common/request-context';
import { Db } from '../../db/client';
import { adminUsers, systemSettings } from '../../db/schema';
import { DomainError } from '../../domain/errors';

type Kind = 'rate' | 'factor' | 'int' | 'yen' | 'bool';
interface Def { key: keyof AppConfig; group: string; label: string; kind: Kind; min?: number; max?: number; help: string }

/** 可在后台修改的参数（密钥、数据库、令牌有效期等不在此列） */
export const SETTINGS: Def[] = [
  { key: 'retailPriceFactor', group: '报价', label: '零售上浮系数', kind: 'factor', min: 0.8, max: 2, help: '没有零售报价规则时：官网含税价 × 该系数' },
  { key: 'retailMinMargin', group: '报价', label: '零售利润下限', kind: 'rate', min: 0, max: 0.5, help: '默认零售价预估净利低于此比例时，订单需审核' },
  { key: 'costCapitalRate', group: '报价', label: '资金成本率', kind: 'rate', min: 0, max: 0.1, help: '利润估算用：占采购实付' },
  { key: 'costQcRate', group: '报价', label: '质检 / 仓储成本率', kind: 'rate', min: 0, max: 0.1, help: '利润估算用：占采购实付' },
  { key: 'paymentFeeRateRetail', group: '报价', label: '零售支付手续费率', kind: 'rate', min: 0, max: 0.1, help: '利润估算用：占客户单价' },
  { key: 'paymentFeeRateWholesale', group: '报价', label: '同行支付手续费率', kind: 'rate', min: 0, max: 0.1, help: '利润估算用：占客户单价' },
  { key: 'depositRate', group: '收款与授信', label: '定金比例', kind: 'rate', min: 0.05, max: 1, help: '定金模式默认收货款的这个比例后开始采购' },
  { key: 'creditApprovalThreshold', group: '收款与授信', label: '授信审批线', kind: 'yen', min: 0, max: 1_000_000_000, help: '申请额度超过此金额需超级管理员批准，否则财务即可' },
  { key: 'creditAlertRatio', group: '收款与授信', label: '授信占用提醒', kind: 'rate', min: 0.5, max: 1, help: '同行授信占用达到额度的此比例时，在工作台提醒' },
  { key: 'statementOverdueDays', group: '收款与授信', label: '对账单逾期天数', kind: 'int', min: 1, max: 365, help: '账期结束后超过此天数未付清，提醒催款（同行付款期限确定后调整）' },
  { key: 'taskDeadlineHours', group: '买手', label: '任务完成时限（小时）', kind: 'int', min: 1, max: 72, help: '买手接单后需在此时间内上传凭证，超时自动关闭' },
  { key: 'buyerTimeoutPenalty', group: '买手', label: '超时扣分', kind: 'int', min: 0, max: 50, help: '任务超时扣买手信用分' },
  { key: 'taskUnclaimedMinutes', group: '买手', label: '无人抢单提醒（分钟）', kind: 'int', min: 5, max: 1440, help: '抢单任务发布后这么久没人接，提醒采购主管指派' },
  { key: 'acceptNoReasonReturns', group: '售后', label: '接受无理由退货', kind: 'bool', help: '关闭时售后类型"客户退货（无理由）"不能提交' },
];

@Injectable()
export class SettingsService implements OnModuleInit {
  private readonly defaults: Record<string, unknown>;

  constructor(@Inject(DB) private readonly db: Db, @Inject(APP_CONFIG) private readonly cfg: AppConfig) {
    this.defaults = Object.fromEntries(SETTINGS.map((d) => [d.key, cfg[d.key]]));
  }

  async onModuleInit() { await this.refresh(); }

  /** 从数据库载入覆盖值（没有覆盖的恢复默认） */
  async refresh() {
    const rows = await this.db.select().from(systemSettings);
    const cfg = this.cfg as unknown as Record<string, unknown>;
    for (const d of SETTINGS) {
      const r = rows.find((x) => x.key === d.key);
      cfg[d.key] = r ? r.value : this.defaults[d.key];
    }
  }

  async list() {
    const rows = await this.db.select({ key: systemSettings.key, updatedAt: systemSettings.updatedAt, updatedBy: adminUsers.name })
      .from(systemSettings).leftJoin(adminUsers, eq(adminUsers.id, systemSettings.updatedBy));
    return SETTINGS.map((d) => {
      const r = rows.find((x) => x.key === d.key);
      return { ...d, value: this.cfg[d.key], default: this.defaults[d.key], overridden: !!r, updatedAt: r?.updatedAt ?? null, updatedBy: r?.updatedBy ?? null };
    });
  }

  private def(key: string) {
    const d = SETTINGS.find((x) => x.key === key);
    if (!d) throw new DomainError('unknown_setting', `没有这个参数：${key}`, 404);
    return d;
  }

  private validate(d: Def, v: unknown) {
    if (d.kind === 'bool') {
      if (typeof v !== 'boolean') throw new DomainError('invalid_value', `${d.label}：应为开 / 关`);
      return v;
    }
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new DomainError('invalid_value', `${d.label}：应为数字`);
    if ((d.kind === 'int' || d.kind === 'yen') && !Number.isInteger(v)) throw new DomainError('invalid_value', `${d.label}：应为整数`);
    if ((d.min !== undefined && v < d.min) || (d.max !== undefined && v > d.max)) throw new DomainError('invalid_value', `${d.label}：范围 ${d.min} – ${d.max}`);
    return v;
  }

  async set(key: string, value: unknown) {
    const d = this.def(key);
    const v = this.validate(d, value);
    const from = this.cfg[d.key];
    const u = contextUser();
    await this.db.transaction(async (tx) => {
      await tx.insert(systemSettings).values({ key, value: v, updatedBy: u?.id ?? null, updatedAt: new Date() })
        .onConflictDoUpdate({ target: systemSettings.key, set: { value: v, updatedBy: u?.id ?? null, updatedAt: new Date() } });
      await audit(tx, 'setting', 0, 'updated', { key, label: d.label, from, to: v });
    });
    await this.refresh();
    return (await this.list()).find((x) => x.key === key);
  }

  async reset(key: string) {
    const d = this.def(key);
    const from = this.cfg[d.key];
    await this.db.transaction(async (tx) => {
      await tx.delete(systemSettings).where(eq(systemSettings.key, key));
      await audit(tx, 'setting', 0, 'reset', { key, label: d.label, from, to: this.defaults[d.key] });
    });
    await this.refresh();
    return (await this.list()).find((x) => x.key === key);
  }
}
