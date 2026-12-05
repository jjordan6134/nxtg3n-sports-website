import type { Metadata } from "next";
import Link from "next/link";
import { StoreProductCard } from "@/components/store-product-card";
import { SectionHeading } from "@/components/ui";
import { getPrintifyProducts, printifyConfigured } from "@/lib/printify";

export const metadata: Metadata = {
  title: "NXTG3N Merchandise Store",
  description: "Shop official NXTG3N Sports apparel, athlete collections, and performance-inspired merchandise.",
  alternates: { canonical: "/store" },
};

export default async function StorePage() {
  const products = await getPrintifyProducts();
  return (
    <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8">
      <SectionHeading
        eyebrow="Official Store"
        title="Wear the next generation"
        intro="Official NXTG3N drops, athlete collections, and performance-inspired gear—selected here and fulfilled by our merchandise partner."
        as="h1"
      />

      {products.length > 0 ? (
        <div className="mt-12 grid gap-7 sm:grid-cols-2 xl:grid-cols-3">
          {products.map((product) => <StoreProductCard key={product.id} product={product} />)}
        </div>
      ) : (
        <section className="mt-12 rounded-[2rem] border border-[#2AFF7D]/25 bg-[#101722] p-8 sm:p-12">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#2AFF7D]">Merchandise access</p>
          <h2 className="mt-4 text-3xl font-black text-white">Shop the current NXTG3N collection</h2>
          <p className="mt-4 max-w-2xl leading-7 text-[#C7CCD6]">{printifyConfigured ? "The latest catalog is temporarily unavailable here. You can still shop the complete collection through our secure merchandise partner." : "Our live catalog connection is being finalized. The complete collection is available now through our secure merchandise partner."}</p>
          <Link href={process.env.PRINTIFY_STORE_URL || "https://nxt-level-athletics.printify.me/"} target="_blank" rel="noopener noreferrer" className="mt-7 inline-flex rounded-full bg-[#1F6AE1] px-6 py-3 font-semibold text-white transition hover:bg-[#2E7BFF]">Shop the collection</Link>
        </section>
      )}

      <aside className="mt-12 grid gap-5 rounded-[2rem] border border-white/10 bg-[#0B0E11] p-8 md:grid-cols-3">
        {[["NXTG3N designed", "The storefront and collections are curated for the NXTG3N community."], ["Made to order", "Items are produced after purchase to reduce unnecessary inventory and waste."], ["Secure fulfillment", "Payment, production, shipping, and order support are handled by our merchandise partner."]].map(([title, copy]) => <div key={title}><h2 className="font-bold text-white">{title}</h2><p className="mt-2 text-sm leading-6 text-[#C7CCD6]">{copy}</p></div>)}
      </aside>
    </div>
  );
}
