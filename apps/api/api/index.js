// Vercel function: every request is rewritten here (vercel.json). The code is
// the API bundled into one CommonJS file (dist/vercel.cjs, made by the build:
// see scripts/bundle-vercel.mjs for why it is bundled).
module.exports = require("../dist/vercel.cjs").handler;
