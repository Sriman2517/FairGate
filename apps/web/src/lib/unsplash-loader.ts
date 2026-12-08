"use client";

// Every photo on the site comes from Unsplash's image CDN, which resizes and compresses it
// (WebP or AVIF where the browser supports it) for each width next/image asks for.
export default function unsplashLoader({ src, width, quality }: { src: string; width: number; quality?: number }) {
  return `https://images.unsplash.com/${src}?auto=format&fit=crop&w=${width}&q=${quality ?? 70}`;
}
