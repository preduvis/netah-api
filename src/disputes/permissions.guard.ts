import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from './permissions.decorator';
import { DisputePermission } from './dispute.enums';
import { hasPermission } from './admin-permissions';

/** Run after AdminJwtAuthGuard. Requires ALL listed permissions. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const required = this.reflector.get<DisputePermission[]>(
      PERMISSIONS_KEY,
      ctx.getHandler(),
    );
    if (!required?.length) return true;
    const admin = ctx.switchToHttp().getRequest().user;
    if (!admin || !required.every((p) => hasPermission(admin, p))) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'You do not have permission to perform this action',
      });
    }
    return true;
  }
}
