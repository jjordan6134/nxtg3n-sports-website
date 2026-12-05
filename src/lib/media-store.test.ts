import test from "node:test";
import assert from "node:assert/strict";
import { mediaDatabaseUrl } from "./media-store";

test("website database prefers the dedicated variable and retains the legacy fallback", () => {
  assert.equal(mediaDatabaseUrl({ NXTG3N_DATABASE_URL: "dedicated", DATABASE_URL: "legacy" }), "dedicated");
  assert.equal(mediaDatabaseUrl({ NXTG3N_DATABASE_URL: "dedicated" }), "dedicated");
  assert.equal(mediaDatabaseUrl({ DATABASE_URL: "legacy" }), "legacy");
  assert.equal(mediaDatabaseUrl({ NXTG3N_DATABASE_URL: "", DATABASE_URL: "legacy" }), "legacy");
  assert.throws(() => mediaDatabaseUrl({}), { status: 503 });
  assert.throws(() => mediaDatabaseUrl({ NXTG3N_DATABASE_URL: "", DATABASE_URL: "" }), { status: 503 });
});
