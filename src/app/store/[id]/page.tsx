import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BrandImage } from "@/components/brand-image";
import { JsonLd } from "@/components/json-ld";
import { getPrintifyProduct, getProductCheckoutUrl, getProductPrice, plainTextDescription } from "@/lib/printify";

type ProductPageProps = { params: Promise<{ id: string }> };
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export async function generateMetadata({ params }: ProductPageProps): Promise<Metadata> {
  const { id } = await params;
  const product = await getPrintifyProduct(id);
  if (!product) return { title: "Merchandise" };
  const description = plainTextDescription(product.description).slice(0, 160);
  return { title: product.title, description, alternates: { canonical: `/store/${product.id}` }, openGraph: { title: product.title, description, images: product.images[0]?.src ? [product.images[0].src] : [] } };
}

export default async function ProductPage({ params }: ProductPageProps) {
  const { id } = await params;
  const product = await getPrintifyProduct(id);
  if (!product) notFound();
  const image = product.images.find((item) => item.is_default) ?? product.images[0];
  const variants = product.variants.filter((variant) => variant.is_enabled && variant.is_available !== false);
  const description = plainTextDescription(product.description);
  const checkoutUrl = getProductCheckoutUrl(product);
  const price = getProductPrice(product);

  return (
    <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
      <JsonLd data={{ "@context": "https://schema.org", "@type": "Product", name: product.title, description, image: product.images.map((item) => item.src), brand: { "@type": "Brand", name: "NXTG3N Sports" }, offers: { "@type": "Offer", priceCurrency: "USD", price, availability: variants.length ? "https://schema.org/InStock" : "https://schema.org/OutOfStock", url: checkoutUrl } }} />
      <Link href="/store" className="text-sm font-semibold text-[#2AFF7D] hover:text-white">← Back to store</Link>
      <div className="mt-8 grid gap-10 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="relative aspect-square overflow-hidden rounded-[2rem] bg-white">
          <BrandImage src={image?.src} alt={product.title} fill priority sizes="(min-width: 1024px) 55vw, 100vw" className="object-contain p-5" />
        </div>
        <div className="lg:py-6">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[#2AFF7D]">Official NXTG3N merchandise</p>
          <h1 className="mt-4 text-4xl font-black text-white sm:text-5xl">{product.title}</h1>
          <p className="mt-5 text-2xl font-bold text-white">From {money.format(price)}</p>
          {description && <p className="mt-6 leading-8 text-[#C7CCD6]">{description}</p>}
          {variants.length > 0 && <div className="mt-8"><h2 className="text-sm font-bold uppercase tracking-[0.16em] text-white">Available options</h2><div className="mt-3 flex flex-wrap gap-2">{variants.slice(0, 30).map((variant) => <span key={variant.id} className="rounded-full border border-white/15 bg-white/5 px-3 py-2 text-xs text-[#C7CCD6]">{variant.title}</span>)}</div></div>}
          <a href={checkoutUrl} target="_blank" rel="noopener noreferrer" className="mt-9 inline-flex w-full items-center justify-center rounded-full bg-[#1F6AE1] px-6 py-4 font-bold text-white transition hover:bg-[#2E7BFF] sm:w-auto">Select options and buy securely</a>
          <p className="mt-4 text-xs leading-5 text-[#8F98A8]">Checkout, production, shipping, and order support are securely handled by our merchandise fulfillment partner.</p>
        </div>
      </div>
    </div>
  );
}
