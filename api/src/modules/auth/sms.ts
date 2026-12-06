import { Injectable, Logger } from '@nestjs/common';

/** 短信发送接口：正式接入短信服务商时实现这个接口并替换 provider */
export abstract class SmsSender {
  abstract send(phone: string, message: string): Promise<void>;
}

/** 开发用：只写日志，不真正发送 */
@Injectable()
export class LogSmsSender extends SmsSender {
  private readonly log = new Logger('SMS');
  async send(phone: string, message: string) {
    this.log.log(`→ ${phone.replace(/\d(?=\d{4})/g, '*')}: ${message}`);
  }
}
