import type { Metadata } from "next";
import { connection } from "next/server";
import localFont from "next/font/local";
import "./globals.css";
import "./experience.css";
import "./showcase.css";
import "./feedback.css";
import "./sky.css";
import Motion from "@/components/ui/Motion";
import { APP_METADATA } from "@/lib/constants";
import Providers from "./providers";


const outfit = localFont({ src: "../../node_modules/@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2", display: "swap", weight: "100 900", variable: "--font-outfit" });
const spaceGrotesk = localFont({ src: "../../node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2", display: "swap", weight: "300 700", variable: "--font-space" });

export const metadata: Metadata = {
    metadataBase: new URL(APP_METADATA.SITE_URL),
    title: {
        template: "%s | ReLU",
        default: "ReLU | AI/ML and DSA Student Club, Amrita Amaravathi",
    },
    description: APP_METADATA.SITE_DESCRIPTION,
    keywords: ["AI", "Machine Learning", "Student Club", "ReLU", "Deep Learning", "Tech Community"],
    authors: [{ name: "ReLU Tech Team" }],
    openGraph: {
        title: APP_METADATA.SITE_NAME,
        description: "The AI/ML and DSA student club at Amrita Vishwa Vidyapeetham, Amaravathi. Workshops, hackathons and talks.",
        url: APP_METADATA.SITE_URL,
        siteName: "ReLU",
        images: [
            {
                url: APP_METADATA.OG_IMAGE,
                width: 1200,
                height: 630,
                alt: "ReLU AI, ML and DSA Student Club banner",
            },
        ],
        locale: "en_US",
        type: "website",
    },
    twitter: {
        card: "summary_large_image",
        title: "ReLU - AI&ML Club",
        description: "Refining Logic and Unleashing AI.",
        images: [APP_METADATA.OG_IMAGE],
    },
};

export default async function RootLayout({
    children,
}: Readonly<{
    children: React.ReactNode;
}>) {
    // Render every page per request so the CSP nonce from proxy.ts can be applied.
    await connection();
    return (
        <html lang="en" data-scroll-behavior="smooth">
            <body className={`${outfit.variable} ${spaceGrotesk.variable} font-sans`}>
                {process.env.NEXT_PUBLIC_RELU_PREVIEW === 'readonly' && (
                    <div className="preview-notice" role="note">Firebase preview · Live data · Editing disabled</div>
                )}
                <Motion />
                <Providers>
                    {children}
                </Providers>
            </body>
        </html>
    );
}
