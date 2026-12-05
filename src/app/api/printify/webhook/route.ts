import { createHmac, timingSafeEqual } from "node:crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import { NextRequest, NextResponse } from "next/server";

function matchesSignature(received: string | null, body: Buffer, secret: string) {
  if (!received) return false;
  const left = Buffer.from(received);
  const right = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function POST(request: NextRequest) {
  const expectedSecret = process.env.PRINTIFY_WEBHOOK_SECRET;
  if (!expectedSecret) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = Buffer.from(await request.arrayBuffer());
  if (!matchesSignature(request.headers.get("x-pfy-signature"), body, expectedSecret)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let payload: { type?: string; resource?: { id?: string } } | null;
  try {
    payload = JSON.parse(body.toString("utf8"));
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const acceptedEvents = new Set(["product:created", "product:updated", "product:deleted", "product:publish:started"]);
  if (!payload?.type || !acceptedEvents.has(payload.type)) return NextResponse.json({ received: true, refreshed: false });
  revalidateTag("printify-products", "max");
  if (payload.resource?.id) revalidateTag(`printify-product-${payload.resource.id}`, "max");
  revalidatePath("/store");
  return NextResponse.json({ received: true, refreshed: true });
}
