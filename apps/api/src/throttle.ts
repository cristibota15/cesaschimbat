import { timingSafeEqual } from "node:crypto";
import { Inject, Injectable, type ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { InjectThrottlerOptions, InjectThrottlerStorage, ThrottlerGuard, type ThrottlerModuleOptions, type ThrottlerStorage } from "@nestjs/throttler";
import type { Request } from "express";
import { API_CONFIG, type ApiConfig } from "./config.js";

export const WEB_TOKEN_HEADER = "x-lege-web-token";

/**
 * Per-IP rate limit, except for the site's own server. The web renders pages
 * by calling this API from one address, so counting it per IP would turn the
 * limit for one visitor into a limit for all of them (pages answered 500 on
 * 429). The web proves itself with WEB_API_TOKEN, a secret it never sends to
 * browsers. Without a token configured, nobody is exempt.
 */
@Injectable()
export class SiteAwareThrottlerGuard extends ThrottlerGuard {
  private readonly webToken: Buffer | null;

  constructor(
    @InjectThrottlerOptions() options: ThrottlerModuleOptions,
    @InjectThrottlerStorage() storage: ThrottlerStorage,
    reflector: Reflector,
    @Inject(API_CONFIG) config: ApiConfig,
  ) {
    super(options, storage, reflector);
    this.webToken = config.WEB_API_TOKEN ? Buffer.from(config.WEB_API_TOKEN) : null;
  }

  protected override async shouldSkip(context: ExecutionContext): Promise<boolean> {
    if (this.webToken) {
      const sent = context.switchToHttp().getRequest<Request>().headers[WEB_TOKEN_HEADER];
      if (typeof sent === "string") {
        const b = Buffer.from(sent);
        if (b.length === this.webToken.length && timingSafeEqual(b, this.webToken)) return true;
      }
    }
    return super.shouldSkip(context);
  }
}
