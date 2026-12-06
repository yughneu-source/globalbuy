export interface AppConfig {
  databaseUrl: string;
  port: number;
  companyName: string;
  costCapitalRate: number;
  costQcRate: number;
  paymentFeeRateRetail: number;
  paymentFeeRateWholesale: number;
  buyerTimeoutPenalty: number;
  taskDeadlineHours: number;
}

export const APP_CONFIG = Symbol('APP_CONFIG');

const num = (v: string | undefined, d: number) => (v === undefined || v === '' ? d : Number(v));

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const cfg: AppConfig = {
    databaseUrl: env.DATABASE_URL ?? '',
    port: num(env.PORT, 3000),
    companyName: env.COMPANY_NAME ?? '',
    costCapitalRate: num(env.COST_CAPITAL_RATE, 0.005),
    costQcRate: num(env.COST_QC_RATE, 0.005),
    paymentFeeRateRetail: num(env.PAYMENT_FEE_RATE_RETAIL, 0.015),
    paymentFeeRateWholesale: num(env.PAYMENT_FEE_RATE_WHOLESALE, 0),
    buyerTimeoutPenalty: num(env.BUYER_TIMEOUT_PENALTY, 5),
    taskDeadlineHours: num(env.TASK_DEADLINE_HOURS, 6),
  };
  if (!cfg.databaseUrl) throw new Error('DATABASE_URL 未设置');
  if (!cfg.companyName) throw new Error('COMPANY_NAME 未设置（出口人名称，必须是本公司）');
  return cfg;
}
