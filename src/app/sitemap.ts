import { MetadataRoute } from 'next';
import { APP_METADATA } from '@/lib/constants';

export default function sitemap(): MetadataRoute.Sitemap {
    const baseUrl = APP_METADATA.SITE_URL;

    return [
        ...["forms", "ex-core"].map(path => ({ url: `${baseUrl}/${path}` })),
        {
            url: baseUrl,
            changeFrequency: 'yearly',
            priority: 1,
        },
        {
            url: `${baseUrl}/about`,
            changeFrequency: 'monthly',
            priority: 0.8,
        },
        {
            url: `${baseUrl}/events`,
            changeFrequency: 'weekly',
            priority: 0.9,
        },
        {
            url: `${baseUrl}/resources`,
            changeFrequency: 'weekly',
            priority: 0.8,
        },
        {
            url: `${baseUrl}/alumni`,
            changeFrequency: 'monthly',
            priority: 0.7,
        },
        {
            url: `${baseUrl}/contact`,
            changeFrequency: 'yearly',
            priority: 0.7,
        },
        {
            url: `${baseUrl}/privacy`,
            changeFrequency: 'yearly',
            priority: 0.5,
        },
        {
            url: `${baseUrl}/terms`,
            changeFrequency: 'yearly',
            priority: 0.5,
        },
    ];
}
