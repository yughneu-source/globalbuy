import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Response } from 'express';
import { ZodError } from 'zod';
import { DomainError } from '../domain/errors';

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly log = new Logger('Error');
  catch(e: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (e instanceof DomainError) {
      res.status(e.status).json({ code: e.code, message: e.message });
    } else if (e instanceof ZodError) {
      // 控制器里直接 .parse() 的查询参数校验失败
      res.status(400).json({ code: 'validation_error', message: e.issues[0]?.message ?? '参数错误',
        issues: e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    } else if (e instanceof HttpException) {
      const body = e.getResponse();
      res.status(e.getStatus()).json(typeof body === 'string' ? { code: 'http_error', message: body } : body);
    } else {
      this.log.error(e);
      res.status(500).json({ code: 'internal_error', message: '服务器错误' });
    }
  }
}
