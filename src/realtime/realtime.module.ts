import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { envs } from '../config/envs.js';
import { User } from '../auth/entities/user.entity.js';
import { Employee } from '../employees/entities/employee.entity.js';
import { Account } from '../orders/entities/account.entity.js';
import { AccountLocation } from '../orders/entities/account-location.entity.js';
import { RealtimeGateway } from './realtime.gateway.js';
import { RealtimeService } from './realtime.service.js';

@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature([User, Employee, Account, AccountLocation]),
    JwtModule.register({ secret: envs.jwtSecret }),
  ],
  providers: [RealtimeService, RealtimeGateway],
  exports: [RealtimeService],
})
export class RealtimeModule {}
