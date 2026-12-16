import { Feature } from "./features.js";
import {
  AccountError,
  deleteAccount,
  deleteBookmark,
  exportAccount,
  followAct,
  listAlerts,
  listBookmarks,
  countUnreadNotifications,
  listNotifications,
  markNotificationsRead,
  planForUser,
  requestLoginToken,
  revokeSession,
  saveBookmark,
  unfollowAct,
  unsubscribeByToken,
  updateProfile,
  verifyLoginToken,
  type PublicUser,
} from "@lege/core";
import type { Db } from "@lege/db";
import {

  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  Inject,

  Param,
  Patch,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { API_CONFIG, type ApiConfig } from "./config.js";
import { DB } from "./infra.module.js";
import { Mailer } from "./mailer.js";
import { clearSessionCookie, CurrentUser, readCookie, requireCsrfHeader, SESSION_COOKIE, SessionGuard, setSessionCookie } from "./session.js";
import { ZodPipe } from "./zod.js";

const RequestLinkBody = z.object({ email: z.string().trim().min(3).max(254) }).strict();
const VerifyBody = z.object({ token: z.string().min(20).max(200) }).strict();
const ProfileBody = z
  .object({ name: z.string().trim().min(1).max(100).nullable().optional(), emailNotifications: z.boolean().optional() })
  .strict()
  .refine((b) => b.name !== undefined || b.emailNotifications !== undefined, "Give name or emailNotifications");
const UnsubscribeBody = z.object({ token: z.uuid() }).strict();
const DeleteBody = z.object({ confirm: z.literal("STERGE") }).strict();
const BookmarkBody = z
  .object({ actId: z.uuid(), articleKey: z.string().trim().regex(/^[0-9A-Za-z^#]{1,20}$/).nullable().optional(), note: z.string().trim().max(1000).nullable().optional() })
  .strict();
const ReadBody = z
  .object({ ids: z.array(z.uuid()).max(500).optional(), all: z.boolean().optional() })
  .strict()
  .refine((b) => b.all === true || (b.ids?.length ?? 0) > 0, "Give ids or all: true");
const Uuid = z.uuid();

function accountError(err: unknown): never {
  if (err instanceof AccountError) {
    const status = err.code === "RATE_LIMITED" ? 429 : err.code === "LIMIT_REACHED" ? 403 : err.code === "ACT_NOT_FOUND" || err.code === "NOT_FOUND" ? 404 : 400;
    throw new HttpException({ error: err.code, message: err.message }, status);
  }
  throw err;
}

@Feature("accounts")
@Controller("v1/auth")
export class AuthController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(Mailer) private readonly mailer: Mailer,
  ) {}

  /** Always 202 for a well-formed address, whether or not an account exists. */
  @Post("request-link")
  @HttpCode(202)
  async requestLink(@Req() req: Request, @Body(new ZodPipe(RequestLinkBody)) body: z.infer<typeof RequestLinkBody>) {
    requireCsrfHeader(req);
    try {
      const { email, token } = await requestLoginToken(this.db, body.email);
      const link = new URL("/autentificare/confirmare", this.config.WEB_URL);
      link.searchParams.set("token", token);
      const sent = await this.mailer.sendSignInLink(email, link.toString());
      return { sent: true, ...(this.config.NODE_ENV !== "production" && sent.devLink ? { devLink: sent.devLink } : {}) };
    } catch (err) {
      return accountError(err);
    }
  }

  @Post("verify")
  @HttpCode(200)
  async verify(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body(new ZodPipe(VerifyBody)) body: z.infer<typeof VerifyBody>) {
    requireCsrfHeader(req);
    try {
      const r = await verifyLoginToken(this.db, body.token, { userAgent: req.headers["user-agent"] ?? null });
      setSessionCookie(res, this.config, r.sessionToken, r.expiresAt);
      return { user: r.user };
    } catch (err) {
      return accountError(err);
    }
  }

  @Post("logout")
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    requireCsrfHeader(req);
    const token = readCookie(req, SESSION_COOKIE);
    if (token) await revokeSession(this.db, token);
    clearSessionCookie(res, this.config);
  }
}

@UseGuards(SessionGuard)
@Feature("accounts")
@Controller("v1/me")
export class MeController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  @Get()
  me(@CurrentUser() user: PublicUser) {
    return { user };
  }

  @Patch()
  async profile(@CurrentUser() user: PublicUser, @Body(new ZodPipe(ProfileBody)) body: z.infer<typeof ProfileBody>) {
    return { user: await updateProfile(this.db, user.id, body) };
  }

  @Get("export")
  async export(@CurrentUser() user: PublicUser, @Res({ passthrough: true }) res: Response) {
    res.setHeader("Content-Disposition", `attachment; filename="date-cont-${new Date().toISOString().slice(0, 10)}.json"`);
    return exportAccount(this.db, user.id);
  }

  @Delete()
  @HttpCode(204)
  async remove(@CurrentUser() user: PublicUser, @Res({ passthrough: true }) res: Response, @Body(new ZodPipe(DeleteBody)) _body: z.infer<typeof DeleteBody>) {
    await deleteAccount(this.db, user.id);
    clearSessionCookie(res, this.config);
  }

  @Get("bookmarks")
  async bookmarks(@CurrentUser() user: PublicUser) {
    return { items: (await listBookmarks(this.db, user.id)).map(({ legalAct, ...b }) => ({ ...b, act: legalAct })) };
  }

  @Put("bookmarks")
  async saveBookmark(@CurrentUser() user: PublicUser, @Body(new ZodPipe(BookmarkBody)) body: z.infer<typeof BookmarkBody>) {
    try {
      const { legalAct, ...b } = await saveBookmark(this.db, user.id, body, { limit: (await planForUser(this.db, user.id)).limits.bookmarks });
      return { ...b, act: legalAct };
    } catch (err) {
      return accountError(err);
    }
  }

  @Delete("bookmarks/:id")
  @HttpCode(204)
  async deleteBookmark(@CurrentUser() user: PublicUser, @Param("id", new ZodPipe(Uuid)) id: string) {
    await deleteBookmark(this.db, user.id, id).catch(accountError);
  }

  @Get("alerts")
  async alerts(@CurrentUser() user: PublicUser) {
    return { items: (await listAlerts(this.db, user.id)).map(({ legalAct, ...a }) => ({ ...a, act: legalAct })) };
  }

  @Put("alerts/:actId")
  async follow(@CurrentUser() user: PublicUser, @Param("actId", new ZodPipe(Uuid)) actId: string) {
    try {
      const { legalAct, ...a } = await followAct(this.db, user.id, actId, { limit: (await planForUser(this.db, user.id)).limits.alerts });
      return { ...a, act: legalAct };
    } catch (err) {
      return accountError(err);
    }
  }

  @Delete("alerts/:actId")
  @HttpCode(204)
  async unfollow(@CurrentUser() user: PublicUser, @Param("actId", new ZodPipe(Uuid)) actId: string) {
    await unfollowAct(this.db, user.id, actId).catch(accountError);
  }

  @Get("notifications")
  notifications(@CurrentUser() user: PublicUser) {
    return listNotifications(this.db, user.id);
  }

  /** Cheap enough for the web app to poll for the header badge. */
  @Get("notifications/unread")
  async unread(@CurrentUser() user: PublicUser) {
    return { unread: await countUnreadNotifications(this.db, user.id) };
  }

  @Post("notifications/read")
  @HttpCode(204)
  async read(@CurrentUser() user: PublicUser, @Body(new ZodPipe(ReadBody)) body: z.infer<typeof ReadBody>) {
    await markNotificationsRead(this.db, user.id, body);
  }
}

/** The unsubscribe link in notification emails; works without signing in. */
@Feature("accounts")
@Controller("v1/notifications")
export class UnsubscribeController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Post("unsubscribe")
  @HttpCode(204)
  async unsubscribe(@Req() req: Request, @Body(new ZodPipe(UnsubscribeBody)) body: z.infer<typeof UnsubscribeBody>) {
    requireCsrfHeader(req);
    await unsubscribeByToken(this.db, body.token);
  }
}
