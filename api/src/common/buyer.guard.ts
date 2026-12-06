import { CanActivate, createParamDecorator, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';

/**
 * 买手身份（临时实现）：读取请求头 x-buyer-id。
 * TODO(M1 下一步)：替换为买手登录（手机号验证码 + JWT）。
 */
@Injectable()
export class BuyerGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest();
    const id = Number(req.headers['x-buyer-id']);
    if (!Number.isInteger(id) || id <= 0) throw new UnauthorizedException({ code: 'unauthorized', message: '缺少买手身份' });
    req.buyerId = id;
    return true;
  }
}

export const BuyerId = createParamDecorator((_: unknown, ctx: ExecutionContext): number => ctx.switchToHttp().getRequest().buyerId);
