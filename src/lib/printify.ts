import "server-only";

const API_BASE = "https://api.printify.com/v1";

export type PrintifyImage = { src: string; variant_ids?: number[]; position?: string; is_default?: boolean };
export type PrintifyVariant = { id: number; title: string; price: number; is_enabled: boolean; is_available?: boolean };
export type PrintifyProduct = {
  id: string; title: string; description: string; tags?: string[]; images: PrintifyImage[];
  variants: PrintifyVariant[]; visible: boolean; is_locked?: boolean;
  external?: { id?: string; handle?: string };
};

type PrintifyProductList = { data: PrintifyProduct[] };

export const printifyConfigured = Boolean(process.env.PRINTIFY_API_TOKEN && process.env.PRINTIFY_SHOP_ID);

function printifyHeaders() {
  return { Authorization: `Bearer ${process.env.PRINTIFY_API_TOKEN}`, "User-Agent": "NXTG3N Sports Store" };
}

export async function getPrintifyProducts(): Promise<PrintifyProduct[]> {
  if (!printifyConfigured) return [];
  const response = await fetch(`${API_BASE}/shops/${process.env.PRINTIFY_SHOP_ID}/products.json?limit=100`, {
    headers: printifyHeaders(), next: { revalidate: 900, tags: ["printify-products"] },
  });
  if (!response.ok) {
    console.error(`Printify product sync failed with status ${response.status}.`);
    return [];
  }
  const result = (await response.json()) as PrintifyProductList;
  return result.data.filter((product) => product.visible);
}

export async function getPrintifyProduct(id: string): Promise<PrintifyProduct | null> {
  if (!printifyConfigured) return null;
  const response = await fetch(`${API_BASE}/shops/${process.env.PRINTIFY_SHOP_ID}/products/${encodeURIComponent(id)}.json`, {
    headers: printifyHeaders(), next: { revalidate: 900, tags: ["printify-products", `printify-product-${id}`] },
  });
  if (!response.ok) return null;
  const product = (await response.json()) as PrintifyProduct;
  return product.visible ? product : null;
}

export function getProductPrice(product: PrintifyProduct) {
  const prices = product.variants.filter((variant) => variant.is_enabled).map((variant) => variant.price);
  return prices.length ? Math.min(...prices) / 100 : 0;
}

export function getProductCheckoutUrl(product: PrintifyProduct) {
  const storeUrl = (process.env.PRINTIFY_STORE_URL ?? "https://nxt-level-athletics.printify.me").replace(/\/$/, "");
  const handle = product.external?.handle;
  if (!handle) return storeUrl;
  if (/^https?:\/\//.test(handle)) return handle;
  if (handle.startsWith("/product/")) return `${storeUrl}${handle}`;
  return `${storeUrl}/product/${handle.replace(/^\//, "")}`;
}

export function plainTextDescription(description: string) {
  return description.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}
