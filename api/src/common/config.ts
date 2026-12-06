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
  retailPriceFactor: number;       // 零售 / 海外客户没有设置报价规则时：官网含税价 × 这个系数（默认 1.10）
  retailMinMargin: number;         // 默认零售价的利润下限，低于需审核
  acceptNoReasonReturns: boolean;  // 是否接受无理由退货（售后类型"客户退货"）；默认不接受，待老板决定
  depositRate: number;             // 定金比例（默认 30%）：付定金后开始采购，付清尾款才能发货
  creditApprovalThreshold: number; // 授信额度超过这个数（日元）需超级管理员批准，否则财务即可
  creditAlertRatio: number;        // 授信占用达到额度的这个比例时提醒客户经理 / 财务（默认 90%）
  statementOverdueDays: number;    // 对账单账期结束后超过这么多天未付清，提醒催款（默认 30 天，付款期限待定）
  taskUnclaimedMinutes: number;    // 抢单任务发布后这么久没人抢，提醒采购主管指派（默认 60 分钟）
  jwtSecret: string;
  adminTokenTtl: number;   // 秒
  buyerTokenTtl: number;   // 秒
  customerTokenTtl: number; // 秒
  smsDevEcho: boolean;     // 开发用：验证码直接返回（生产必须关闭）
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
    retailPriceFactor: num(env.RETAIL_PRICE_FACTOR, 1.1),
    retailMinMargin: num(env.RETAIL_MIN_MARGIN, 0.05),
    depositRate: num(env.DEPOSIT_RATE, 0.3),
    acceptNoReasonReturns: env.ACCEPT_NO_REASON_RETURNS === '1',
    creditApprovalThreshold: num(env.CREDIT_APPROVAL_THRESHOLD, 2_000_000),
    creditAlertRatio: num(env.CREDIT_ALERT_RATIO, 0.9),
    statementOverdueDays: num(env.STATEMENT_OVERDUE_DAYS, 30),
    taskUnclaimedMinutes: num(env.TASK_UNCLAIMED_MINUTES, 60),
    jwtSecret: env.JWT_SECRET ?? '',
    adminTokenTtl: num(env.ADMIN_TOKEN_TTL, 12 * 3600),
    buyerTokenTtl: num(env.BUYER_TOKEN_TTL, 7 * 24 * 3600),
    customerTokenTtl: num(env.CUSTOMER_TOKEN_TTL, 7 * 24 * 3600),
    smsDevEcho: env.SMS_DEV_ECHO === '1',
  };
  if (!cfg.databaseUrl) throw new Error('DATABASE_URL 未设置');
  if (!cfg.companyName) throw new Error('COMPANY_NAME 未设置（出口人名称，必须是本公司）');
  if (cfg.jwtSecret.length < 32) throw new Error('JWT_SECRET 至少 32 个字符（可用 openssl rand -base64 48 生成）');
  if (cfg.smsDevEcho && env.NODE_ENV === 'production') throw new Error('生产环境不能开启 SMS_DEV_ECHO');
  return cfg;
}
