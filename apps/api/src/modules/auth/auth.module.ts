import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { ScopeContextController } from './scope-context.controller';
import { TenantScopeService } from './tenant-scope.service';

@Global()
@Module({
  imports: [JwtModule.register({})],
  controllers: [AuthController, ScopeContextController],
  providers: [AuthService, TenantScopeService, JwtAuthGuard],
  exports: [AuthService, TenantScopeService, JwtAuthGuard],
})
export class AuthModule {}
