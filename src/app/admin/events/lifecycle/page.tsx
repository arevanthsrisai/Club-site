"use client";

import { useWorkspace } from "@/components/admin/Workspace";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * /admin/events/lifecycle now redirects to /admin/events.
 * /admin/events is the canonical event-management page; it combines event
 * CRUD with Registration/Attendance/Feedback workflow lifecycle controls
 * (start, stop, restart, reset) so there is a single source of truth.
 */
export default function LifecycleRedirect() {
    const router = useRouter();
    const base = useWorkspace();

    useEffect(() => {
        router.replace(`${base}/events`);
    }, [router, base]);

    return null;
}
