// CommonJS startup wrapper for cPanel LiteSpeed / Phusion Passenger.
// Set "Application startup file" to "app.cjs" to avoid ERR_REQUIRE_ESM errors on Node 20+.
import("./server.js").catch((err) => {
  console.error("Failed to start server.js:", err);
  process.exit(1);
});
