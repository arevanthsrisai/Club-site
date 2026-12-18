"use client";
import { useRouter } from 'next/navigation';
import { useWorkspace } from '@/components/admin/Workspace';
import SettingsPanel from '@/components/admin/SettingsPanel';
export default function SettingsPage() {
    const router = useRouter();
    const base = useWorkspace();
    return <section className="mx-auto max-w-4xl space-y-5"><h1 className="text-3xl font-bold text-white">Club settings</h1><SettingsPanel onClose={()=>router.push(base)}/></section>;
}
