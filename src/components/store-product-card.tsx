import Image from "next/image";
import Link from "next/link";
import { getProductPrice, plainTextDescription, type PrintifyProduct } from "@/lib/printify";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function StoreProductCard({ product }: { product: PrintifyProduct }) {
  const image = product.images.find((item) => item.is_default) ?? product.images[0];
  const description = plainTextDescription(product.description);
  return (
    <article className="group overflow-hidden rounded-[2rem] border border-white/10 bg-[#101722] transition hover:-translate-y-1 hover:border-[#2AFF7D]/40">
      <Link href={`/store/${product.id}`} className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2AFF7D]">
        <div className="relative aspect-square overflow-hidden bg-white">
          {image ? <Image src={image.src} alt={product.title} fill sizes="(min-width: 1280px) 33vw, (min-width: 640px) 50vw, 100vw" className="object-contain p-3 transition duration-500 group-hover:scale-[1.03]" /> : <div className="flex h-full items-center justify-center text-sm font-semibold text-black/50">NXTG3N merchandise</div>}
        </div>
        <div className="p-6">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#2AFF7D]">NXTG3N Merch</p>
          <h2 className="mt-3 text-xl font-black text-white">{product.title}</h2>
          {description && <p className="mt-3 line-clamp-2 text-sm leading-6 text-[#C7CCD6]">{description}</p>}
          <div className="mt-5 flex items-center justify-between gap-4">
            <span className="font-bold text-white">From {money.format(getProductPrice(product))}</span>
            <span className="text-sm font-semibold text-[#2AFF7D]">View item →</span>
          </div>
        </div>
      </Link>
    </article>
  );
}
