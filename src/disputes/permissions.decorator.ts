import { SetMetadata } from '@nestjs/common';
import { DisputePermission } from './dispute.enums';

export const PERMISSIONS_KEY = 'dispute-permissions';
export const RequirePermission = (...permissions: DisputePermission[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);
