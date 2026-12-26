import ResourceSearch from "@/components/public/ResourceSearch";
import ResourceCard from "@/components/ui/ResourceCard";
import { ResourceCategory } from "@/types";
import ResourceCategoryTabs from "@/components/public/ResourceCategoryTabs";
import { Metadata } from "next";
import { getResources } from "@/services/resources";
import { publicRead } from "@/lib/publicRead";

const readResources = publicRead(() => getResources({ throwOnError: true }), 20_000);

export const metadata: Metadata = {
    title: "Learning Resources",
    description: "Curated collection of AI/ML and DSA resources for all levels.",
};

export const revalidate = 0;

export default async function ResourcesPage({
    searchParams,
}: {
    searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
    const [allResources, { category }] = await Promise.all([readResources().catch(() => []), searchParams]);

    // Unknown or absent category param falls back to AIML.
    const activeCategory: ResourceCategory =
        category === "AIML" || category === "DSA" || category === "General" ? category : "AIML";
    const resources = allResources.filter(r => r.category === activeCategory);

    const displayTitle = activeCategory === 'AIML'
        ? "AI / ML Resources"
        : activeCategory === 'DSA'
          ? "DSA Resources"
          : "General Resources";
    const displaySubtitle = activeCategory === 'AIML'
        ? "Explore curated materials for Artificial Intelligence & Machine Learning."
        : activeCategory === 'DSA'
          ? "Practice data structures and algorithms with the club’s reading list."
          : "Club-wide picks: tutorials, tooling guides and everything in between.";

    return (
        <div className="min-h-screen pt-32 md:pt-36 pb-20 relative z-[1]">
            {/* Header */}
            <div className="text-center mb-8 relative">
                <h1 className="public-title">
                    {displayTitle}
                </h1>
                <p className="text-gray-400 text-lg mt-4 max-w-2xl mx-auto px-4">
                    {displaySubtitle}
                </p>
            </div>

            {/* Category Tabs */}
            <ResourceCategoryTabs activeCategory={activeCategory} />

            {/* Grid */}
            <div className="max-w-[1400px] mx-auto px-4 sm:px-6">
                {resources.length > 0 ? (
                    <ResourceSearch key={activeCategory} index={resources.map(r => `${r.title} ${r.description || ""}`)}>
                        {resources.map((resource) => (
                            <ResourceCard key={resource.id} resource={resource} />
                        ))}
                    </ResourceSearch>
                ) : (
                    <div className="directory-empty">
                        <p className="text-xl text-gray-400">No {displayTitle.toLowerCase()} available yet.</p>
                        <p className="text-sm text-gray-500 mt-2">Try another category or check back later.</p>
                    </div>
                )}
            </div>
        </div>
    );
}
