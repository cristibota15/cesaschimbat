import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import helmet from "helmet";
import { Logger } from "nestjs-pino";
import { AppModule } from "./app.module.js";

/** The configured Nest app, shared by the long-running server (main.ts) and the Vercel function (serverless.ts). */
export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.use(helmet());
  app.disable("x-powered-by");
  // One proxy in front: Docker's reverse proxy, or Vercel's edge, which sets X-Forwarded-For to the visitor.
  app.set("trust proxy", 1);
  app.useBodyParser("json", { limit: "100kb" });
  return app;
}
