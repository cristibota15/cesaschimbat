import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerModule } from "@nestjs/throttler";
import { SiteAwareThrottlerGuard } from "./throttle.js";
import { LoggerModule } from "nestjs-pino";
import { ActsController } from "./acts.controller.js";
import { AdminController, AdminTokenGuard } from "./admin.controller.js";
import { HealthController } from "./health.controller.js";
import { InfraModule } from "./infra.module.js";
import { AuthController, MeController, UnsubscribeController } from "./auth.controller.js";
import { answerModelFromConfig, ANSWER_MODEL } from "./assistant.js";
import { AssistantController } from "./assistant.controller.js";
import { API_CONFIG, type ApiConfig } from "./config.js";
import { MyPlanController, PlansController } from "./plans.controller.js";
import { CatalogController } from "./catalog.controller.js";
import { Mailer } from "./mailer.js";
import { SessionGuard } from "./session.js";
import { ReviewController } from "./review.controller.js";
import { SearchController } from "./search.controller.js";
import { WatchController } from "./watch.controller.js";
import { CodesController } from "./codes.controller.js";
import { DaysController } from "./days.controller.js";
import { CronController } from "./cron.controller.js";
import { FeatureGuard } from "./features.js";

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env["LOG_LEVEL"] ?? "info",
        base: { service: "api" },
        redact: ["req.headers.authorization", "req.headers.cookie"],
        autoLogging: { ignore: (req) => req.url?.startsWith("/health") ?? false },
      },
    }),
    // Per-IP limits. Behind a proxy, configure "trust proxy" so req.ip is the client.
    ThrottlerModule.forRoot([{ name: "default", ttl: 60_000, limit: 120 }]),
    InfraModule,
  ],
  controllers: [
    HealthController,
    CodesController,
    ActsController,
    SearchController,
    CatalogController,
    WatchController,
    DaysController,
    AuthController,
    MeController,
    UnsubscribeController,
    MyPlanController,
    PlansController,
    AssistantController,
    AdminController,
    ReviewController,
    CronController,
  ],
  providers: [
    AdminTokenGuard,
    SessionGuard,
    Mailer,
    { provide: ANSWER_MODEL, inject: [API_CONFIG], useFactory: (config: ApiConfig) => answerModelFromConfig(config) },
    { provide: APP_GUARD, useClass: SiteAwareThrottlerGuard },
    { provide: APP_GUARD, useClass: FeatureGuard },
  ],
})
export class AppModule {}
