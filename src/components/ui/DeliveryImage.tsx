import Image, { type ImageProps } from "next/image";

// Only the bundled public trees may use the optimizer. The server separately
// allowlists the exact files, so a caller cannot use it to fetch dynamic URLs.
export default function DeliveryImage({ src, alt, unoptimized, ...props }: ImageProps) {
    const bundled = typeof src !== "string" || /^\/(?:images|avatars)\/(?:[\w-]+\/)*[\w.-]+$/.test(src);
    return <Image {...props} src={src} alt={alt} unoptimized={unoptimized || !bundled} />;
}
