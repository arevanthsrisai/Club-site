import Link from "next/link";
import { Bot, Code, Blocks } from "lucide-react";
import type { ResourceCategory } from "@/types";

const categories = [
    { label: "AI / ML", value: "AIML", icon: Bot },
    { label: "DSA", value: "DSA", icon: Code },
    { label: "General", value: "General", icon: Blocks },
];

export default function ResourceCategoryTabs({ activeCategory }: { activeCategory: ResourceCategory }) {
    return (
        <nav aria-label="Resource categories" className="mb-10 flex flex-wrap justify-center gap-1.5 px-3 sm:gap-3">
            {categories.map(({ label, value, icon: Icon }) => (
                <Link
                    key={value}
                    href={`/resources?category=${value}`}
                    className="nav-item border border-white/10 bg-white/5 px-3 sm:px-5"
                    aria-current={activeCategory === value ? "page" : undefined}
                >
                    <Icon size={16} aria-hidden="true" className="hidden sm:block" />{label}
                </Link>
            ))}
        </nav>
    );
}
