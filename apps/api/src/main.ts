import { Logger } from "nestjs-pino";
import { createApp } from "./bootstrap.js";
import { API_CONFIG, type ApiConfig } from "./config.js";

async function bootstrap(): Promise<void> {
  const app = await createApp();
  const config = app.get<ApiConfig>(API_CONFIG);
  app.enableShutdownHooks();
  await app.listen(config.API_PORT, "0.0.0.0");
  app.get(Logger).log(`API listening on :${config.API_PORT}`);
}

bootstrap().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
