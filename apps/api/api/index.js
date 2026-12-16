// Vercel function: every request is rewritten here (vercel.json). The code is
// the compiled API (dist/, built by the project's build command).
module.exports = require("../dist/serverless.js").handler;
