"use client";

import FormBuilder, { draftFromForm } from "@/components/admin/FormsFormBuilder";

export default function NewForm() {
    return <div className="max-w-6xl mx-auto"><FormBuilder initial={{id:null,draft:draftFromForm(null)}} /></div>;
}
