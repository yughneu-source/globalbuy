import { Module } from '@nestjs/common';
import { AdminUsersController, AuthController, BuyerAuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { LogSmsSender, SmsSender } from './sms';

@Module({
  controllers: [AuthController, BuyerAuthController, AdminUsersController],
  providers: [AuthService, { provide: SmsSender, useClass: LogSmsSender }],
  exports: [AuthService],
})
export class AuthModule {}
