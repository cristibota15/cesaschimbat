import { CanActivate, ExecutionContext, Inject, Injectable, NotFoundException, SetMetadata } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { API_CONFIG, type ApiConfig } from "./config.js";

/**
 * Product features that can be switched off without removing code. While off,
 * their routes answer 404 FEATURE_DISABLED, as if they did not exist.
 */
export type FeatureName = "accounts" | "assistant";

const FEATURE_KEY = "lege:feature";
export const Feature = (name: FeatureName) => SetMetadata(FEATURE_KEY, name);

export function featureEnabled(config: ApiConfig, name: FeatureName): boolean {
  return name === "accounts" ? config.FEATURE_ACCOUNTS : config.FEATURE_ASSISTANT;
}

@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    const name = this.reflector.getAllAndOverride<FeatureName | undefined>(FEATURE_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!name || featureEnabled(this.config, name)) return true;
    throw new NotFoundException({ error: "FEATURE_DISABLED", message: "Această funcție nu este disponibilă momentan." });
  }
}
