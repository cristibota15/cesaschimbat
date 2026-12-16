// Bundles the compiled API into one CommonJS file for the Vercel function
// (api/index.js). NestJS 12 is ESM-only and is loaded with require() by the
// compiled API and by CommonJS packages such as @nestjs/throttler. Node on a
// dev machine allows require() of ESM, Vercel's function runtime does not, so
// the function crashed with ERR_REQUIRE_ESM. esbuild converts everything into
// one CommonJS file, which needs no require() of ESM at runtime.
import { build } from "esbuild";

await build({
  entryPoints: ["dist/serverless.js"],
  outfile: "dist/vercel.cjs",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  logLevel: "warning",
  // Optional modules that Nest, pg, bullmq and Cloudflare code load only when present.
  external: [
    "@nestjs/microservices",
    "@nestjs/websockets",
    "class-transformer",
    "class-validator",
    "pg-native",
    "@valkey/valkey-glide",
    "cloudflare:sockets",
  ],
});
