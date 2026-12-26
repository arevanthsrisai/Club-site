"use client";

import Image from "@/components/ui/DeliveryImage";
import { useState } from "react";
import { galleryPhoto, localMediaKey, mediaUrl } from "@/lib/mediaVariants";
import GalleryPhoto, { type PhotoProps } from "./GalleryPhoto";
import GalleryVideo from "./GalleryVideo";

interface Item {
    src: string;
    type?: string;
    alt?: string;
    thumbnailKey?: string;
    blurDataURL?: string;
    captions?: { src: string; label: string; srcLang: string }[];
}

export function MediaImage({src,alt,sizes,priority,className,blurDataURL}: PhotoProps) {
    const [failed,setFailed] = useState("");
    if (!src || src === failed) return <span role="img" aria-label={`${alt} unavailable`} className="grid h-full place-items-center bg-black/40 text-white">Image unavailable</span>;
    if (galleryPhoto(localMediaKey(src))) return <GalleryPhoto {...{src,alt,sizes,priority,className,blurDataURL}} />;
    return <Image src={src} alt={alt} sizes={sizes} fill className={className ?? "object-cover"}
        loading={priority ? "eager" : "lazy"} fetchPriority={priority ? "high" : "auto"} onError={() => setFailed(src)} />;
}

export default function GalleryMedia({media, sizes = "(max-width: 767px) 100vw, (max-width: 1023px) 50vw, 374px"}: {media: Item; sizes?: string}) {
    const alt = media.alt || (media.type === "video" ? "Event video" : "Event photo");
    if (media.type === "video") return <GalleryVideo src={media.src} alt={alt} captions={media.captions}
        poster={media.thumbnailKey ? mediaUrl(media.thumbnailKey) : undefined} />;
    const known = !!galleryPhoto(localMediaKey(media.src));
    return <a className={`relative block ${known ? "" : "aspect-[4/3]"}`} href={media.src} target="_blank" rel="noopener noreferrer"
        aria-label={`View full-size photo: ${alt}`}>
        <MediaImage src={media.src} alt={alt} sizes={sizes} blurDataURL={media.blurDataURL} />
    </a>;
}