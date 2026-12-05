import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { NextRequest } from "next/server";
import { POST } from "../app/api/printify/webhook/route";

test("Printify webhook validates the raw body signature and rejects URL secrets", async () => {
  const previous = process.env.PRINTIFY_WEBHOOK_SECRET;
  const secret = "test-webhook-secret";
  process.env.PRINTIFY_WEBHOOK_SECRET = secret;
  const body = JSON.stringify({ type: "other:event" });
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const request = (payload: string, header?: string) => new NextRequest("https://example.com/api/printify/webhook?secret=test-webhook-secret", {
    method: "POST", body: payload, headers: header ? { "x-pfy-signature": header } : {},
  });
  try {
    assert.equal((await POST(request(body, signature))).status, 200);
    assert.equal((await POST(request(body))).status, 401);
    assert.equal((await POST(request(body, `sha256=${"0".repeat(64)}`))).status, 401);
    assert.equal((await POST(request(`${body} `, signature))).status, 401);
    const invalid = "{";
    const invalidSignature = `sha256=${createHmac("sha256", secret).update(invalid).digest("hex")}`;
    assert.equal((await POST(request(invalid, invalidSignature))).status, 400);
  } finally {
    if (previous === undefined) delete process.env.PRINTIFY_WEBHOOK_SECRET;
    else process.env.PRINTIFY_WEBHOOK_SECRET = previous;
  }
});

test("Printify catalog loads all pages and rejects incomplete results", async () => {
  const previousToken = process.env.PRINTIFY_API_TOKEN;
  const previousShop = process.env.PRINTIFY_SHOP_ID;
  const previousFetch = globalThis.fetch;
  process.env.PRINTIFY_API_TOKEN = "test-token";
  process.env.PRINTIFY_SHOP_ID = "123";
  try {
    const { getPrintifyProducts } = await import("./printify");
    const requested: string[] = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requested.push(url.search);
      const page = Number(url.searchParams.get("page"));
      return Response.json({ current_page: page, last_page: 2, data: [{ id: String(page), visible: true }, { id: "hidden", visible: false }] });
    };
    assert.deepEqual((await getPrintifyProducts()).map((product) => product.id), ["1", "2"]);
    assert.deepEqual(requested, ["?limit=50&page=1", "?limit=50&page=2"]);
    globalThis.fetch = async (input) => new URL(String(input)).searchParams.get("page") === "1"
      ? Response.json({ current_page: 1, last_page: 2, data: [{ id: "1", visible: true }] })
      : new Response(null, { status: 503 });
    assert.deepEqual(await getPrintifyProducts(), []);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousToken === undefined) delete process.env.PRINTIFY_API_TOKEN;
    else process.env.PRINTIFY_API_TOKEN = previousToken;
    if (previousShop === undefined) delete process.env.PRINTIFY_SHOP_ID;
    else process.env.PRINTIFY_SHOP_ID = previousShop;
  }
});