import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Inject,
  Injectable,
  Logger,
  Optional,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PortalRole } from '../../db/schema/temple-portal.js';
import type { TempleStatus } from '../../db/schema/temples.js';
import type { AuthenticatedRequest } from '../auth/auth.types.js';
import { passwordChangeRequired } from '../auth/password-change.guard.js';
import { BOOKING_CLOCK, systemClock, type Clock } from '../bookings/clock.js';
import { LAST_SEEN_REFRESH_MS } from './constants.js';
import { portalRoleTooLow, templeAccessDenied, templeSuspended } from './errors.js';
import {
  TEMPLE_PORTAL_REPOSITORY,
  type TemplePortalRepository,
} from './repositories/temple-portal.repository.js';

/**
 * Who the caller is in the portal. It is set ONLY by `TempleScopeGuard`, from the caller's own active membership: no
 * route, query string or body ever supplies a temple id.
 */
export interface TempleScope {
  templeId: string;
  portalRole: PortalRole;
  userId: string;
  /** Read in the same query as the membership: a suspended temple is read-only. */
  templeStatus: TempleStatus;
}

export interface TempleScopedRequest extends AuthenticatedRequest {
  templeScope?: TempleScope;
}

const RANK: Record<PortalRole, number> = { viewer: 0, manager: 1, owner: 2 };
export const rankOf = (role: PortalRole): number => RANK[role];

export const MIN_PORTAL_ROLE_KEY = 'temple-portal:min-role';
export const PORTAL_WRITE_KEY = 'temple-portal:write';

/** The lowest portal role allowed on a route (default `viewer`). */
export const MinPortalRole = (role: PortalRole) => SetMetadata(MIN_PORTAL_ROLE_KEY, role);
/** Marks a route that changes something: answered 409 TEMPLE_SUSPENDED while the temple is suspended. */
export const PortalWrite = () => SetMetadata(PORTAL_WRITE_KEY, true);

/** The caller's portal scope (`req.templeScope`). */
export const CurrentScope = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const scope = ctx.switchToHttp().getRequest<TempleScopedRequest>().templeScope;
  if (!scope) throw templeAccessDenied();
  return scope satisfies TempleScope;
});

/**
 * Guard of every `/temple/*` route (runs after the global AuthGuard and RolesGuard(`temple_admin`)):
 *
 *   1. a signed-in user with the `temple_admin` role;
 *   2. the temporary password has been replaced (403 PASSWORD_CHANGE_REQUIRED, like `RequirePasswordChanged`);
 *   3. an ACTIVE membership (`temple_users`): none or disabled is 403 TEMPLE_ACCESS_DENIED;
 *   4. the portal role is high enough for the route (403 FORBIDDEN);
 *   5. a write on a suspended temple is 409 TEMPLE_SUSPENDED (reads stay allowed).
 *
 * Membership is read from the database on every request, so disabling a user, changing their role or suspending the temple
 * takes effect on the very next call even though their Firebase session is still valid.
 */
@Injectable()
export class TempleScopeGuard implements CanActivate {
  private readonly logger = new Logger(TempleScopeGuard.name);
  private readonly clock: Clock;

  constructor(
    private readonly reflector: Reflector,
    @Inject(TEMPLE_PORTAL_REPOSITORY) private readonly repo: TemplePortalRepository,
    @Optional() @Inject(BOOKING_CLOCK) clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return false;
    const req = context.switchToHttp().getRequest<TempleScopedRequest>();
    const user = req.user;
    if (!user || !user.roles.includes('temple_admin')) throw templeAccessDenied();
    if (user.mustChangePassword) throw passwordChangeRequired();

    const scope = await this.repo.findScope(user.id);
    if (!scope || scope.status !== 'active') throw templeAccessDenied();

    const targets = [context.getHandler(), context.getClass()];
    const min = this.reflector.getAllAndOverride<PortalRole | undefined>(
      MIN_PORTAL_ROLE_KEY,
      targets,
    );
    if (min && rankOf(scope.portalRole) < rankOf(min)) throw portalRoleTooLow(min);
    const write = this.reflector.getAllAndOverride<boolean | undefined>(PORTAL_WRITE_KEY, targets);
    if (write && scope.templeStatus === 'suspended') throw templeSuspended();

    req.templeScope = {
      templeId: scope.templeId,
      portalRole: scope.portalRole,
      userId: scope.userId,
      templeStatus: scope.templeStatus,
    };

    const now = this.clock();
    if (!scope.lastSeenAt || now.getTime() - scope.lastSeenAt.getTime() > LAST_SEEN_REFRESH_MS) {
      // Best effort: never fail a request because the "last seen" stamp could not be written.
      try {
        await this.repo.touchLastSeen(user.id, now, new Date(now.getTime() - LAST_SEEN_REFRESH_MS));
      } catch {
        this.logger.warn('could not update last_seen_at');
      }
    }
    return true;
  }
}
