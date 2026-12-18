"use client";

import { useState } from "react";
import { galleryPhoto, localMediaKey, mediaUrl } from "@/lib/mediaVariants";

export interface PhotoProps {
    src: string;
    alt: string;
    sizes: string;
    className?: string;
    blurDataURL?: string;
    priority?: boolean;
}

/** Precomputed gallery variants bypass a second Next/Sharp encode. */
export default function GalleryPhoto({ src, alt, sizes, className = "block h-auto w-full", blurDataURL, priority }: PhotoProps) {
    const photo = galleryPhoto(localMediaKey(src));
    const [failed, setFailed] = useState("");
    const [loaded, setLoaded] = useState("");
    const preview = blurDataURL && /^data:image\/webp;base64,[a-zA-Z0-9+/=]{1,1024}$/.test(blurDataURL) ? blurDataURL : null;
    if (!photo || failed === src) return <span role="img" aria-label={`${alt} unavailable`} className="grid aspect-video place-items-center bg-black/40 text-sm text-white">Image unavailable</span>;
    const candidates = photo.variants.map(v => `${mediaUrl(v.key)} ${v.width}w`);
    return <picture>
        {candidates.length > 0 && <source type="image/webp" sizes={sizes} srcSet={candidates.join(", ")} />}
        <img src={src} width={photo.width} height={photo.height} alt={alt} className={className}
            decoding="async" loading={priority ? "eager" : "lazy"} fetchPriority={priority ? "high" : "auto"}
            style={preview && loaded !== src ? { backgroundImage: `url(${preview})`, backgroundSize: "cover" } : undefined}
            onLoad={() => setLoaded(src)} onError={() => setFailed(src)} />
    </picture>;
}
