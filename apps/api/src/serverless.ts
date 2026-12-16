import type { IncomingMessage, ServerResponse } from "node:http";
import { createApp } from "./bootstrap.js";

type RequestListener = (req: IncomingMessage, res: ServerResponse) => void;

/*
 * Vercel function entry (api/index.js). A function instance serves many
 * requests, so the Nest app, its database pool included, is built once per
 * instance and reused. A failed start is not cached: the next request retries.
 */
let listener: Promise<RequestListener> | undefined;

async function start(): Promise<RequestListener> {
  const app = await createApp();
  await app.init();
  return app.getHttpAdapter().getInstance() as RequestListener;
}

export async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  listener ??= start().catch((err: unknown) => {
    listener = undefined;
    throw err;
  });
  const handle = await listener;
  // Resolve only once the response is sent, so the platform keeps the call open for long routes (cron).
  await new Promise<void>((resolve) => {
    res.once("finish", resolve);
    res.once("close", resolve);
    handle(req, res);
  });
}
