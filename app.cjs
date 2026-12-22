// CommonJS startup wrapper for cPanel LiteSpeed / Phusion Passenger.
// Set "Application startup file" to "app.cjs" to avoid ERR_REQUIRE_ESM errors on Node 20+.
const path = require("path");
const { pathToFileURL } = require("url");

if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = "production";
}

const serverEntry = pathToFileURL(path.join(__dirname, "server.js")).href;
import(serverEntry).catch((err) => {
  console.error("Failed to start server.js:", err);
  process.exit(1);
});
