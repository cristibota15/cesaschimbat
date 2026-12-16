import { authenticateSession, type PublicUser } from "@lege/core";
import type { Db } from "@lege/db";
import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import type { ApiConfig } from "./config.js";
import { DB } from "./infra.module.js";

export const SESSION_COOKIE = "lege_session";
/** Browsers do not send custom headers cross-site without CORS (which this API does not allow). */
export const CSRF_HEADER = "x-lege-csrf";

const USER_KEY = Symbol("lege.user");
type RequestWithUser = Request & { [USER_KEY]?: PublicUser | null };

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** The signed-in user of this request (looked up once per request). */
export async function sessionUser(db: Db, req: Request): Promise<PublicUser | null> {
  const r = req as RequestWithUser;
  if (r[USER_KEY] !== undefined) return r[USER_KEY];
  const token = readCookie(req, SESSION_COOKIE);
  r[USER_KEY] = token ? await authenticateSession(db, token) : null;
  return r[USER_KEY];
}

export function isStateChanging(req: Request): boolean {
  return !["GET", "HEAD", "OPTIONS"].includes(req.method);
}

export function requireCsrfHeader(req: Request): void {
  if (isStateChanging(req) && req.headers[CSRF_HEADER] !== "1") {
    throw new ForbiddenException({ error: "CSRF_HEADER_MISSING" });
  }
}

export function setSessionCookie(res: Response, config: ApiConfig, token: string, expiresAt: Date): void {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: Response, config: ApiConfig): void {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: "lax", secure: config.NODE_ENV === "production", path: "/" });
}

/** Requires a signed-in user; state-changing calls also need the CSRF header. */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(@Inject(DB) private readonly db: Db) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const user = await sessionUser(this.db, req);
    if (!user) throw new UnauthorizedException({ error: "NOT_SIGNED_IN" });
    requireCsrfHeader(req);
    return true;
  }
}

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): PublicUser => {
  const req = ctx.switchToHttp().getRequest<RequestWithUser>();
  const user = req[USER_KEY];
  if (!user) throw new UnauthorizedException({ error: "NOT_SIGNED_IN" });
  return user;
});

/** Admin-side access: the admin token, or a signed-in user with a role allowed for the route. */
export function hasRole(user: PublicUser | null, roles: ReadonlyArray<PublicUser["role"]>): boolean {
  return !!user && roles.includes(user.role);
}

export type { RequestWithUser, Response };
