"use client";

import Image, { type ImageProps } from "next/image";
import { useState } from "react";
import { brand } from "@/data/site";

type BrandImageProps = Omit<ImageProps, "src" | "onError"> & { src?: string | null };

export function BrandImage({ src, alt, className, style, ...props }: BrandImageProps) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const fallback = !src || src === failedSource;

  return <Image
    {...props}
    src={fallback ? brand.logoPath : src}
    alt={fallback ? (alt ? "NXTG3N Sports logo" : "") : alt}
    className={fallback ? `${className ?? ""} bg-[#0B0E11]` : className}
    style={fallback ? { ...style, objectFit: "contain", objectPosition: "center" } : style}
    onError={() => { if (!fallback) setFailedSource(src); }}
  />;
}