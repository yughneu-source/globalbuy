import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Response } from 'express';
import { DomainError } from '../domain/errors';

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly log = new Logger('Error');
  catch(e: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (e instanceof DomainError) {
      res.status(e.status).json({ code: e.code, message: e.message });
    } else if (e instanceof HttpException) {
      const body = e.getResponse();
      res.status(e.getStatus()).json(typeof body === 'string' ? { code: 'http_error', message: body } : body);
    } else {
      this.log.error(e);
      res.status(500).json({ code: 'internal_error', message: '服务器错误' });
    }
  }
}
