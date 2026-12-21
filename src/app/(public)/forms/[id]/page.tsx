"use client";

/**
 * Public form submission page — /forms/[id].
 *
 * Draft and closed forms are not readable by the rules, so a signed-out
 * visitor sees "not available". The server re-validates availability,
 * answers and duplicates on submit, so nothing here can be bypassed by
 * calling the API directly.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { formAccess, type MyResponse, subscribeToForm, submitFormAnswers, ApiError } from "@/services/forms";
import { computeAvailability, AVAILABILITY_MESSAGE, validateSubmission } from "@/lib/forms";
import { useAuth } from "@/lib/auth";
import FormRenderer, { type RendererValues } from "@/components/forms/FormRenderer";
import type { Form } from "@/types/forms";
import {
    Loader2, CalendarClock, CheckCircle2, ClipboardList, ArrowLeft, Lock,
    AlertTriangle, Send,
} from "lucide-react";

type Phase = "loading" | "unavailable" | "ready" | "submitting" | "success" | "error";

export default function PublicFormPage() {
    const params = useParams<{ id: string }>();
    const formId = params?.id as string;
    const { user, loading } = useAuth();
    // A route or identity change must discard the old answers, private questions
    // and retry token, even if the next access request is denied.
    if (loading) return <div role="status" className="pt-32 text-center">Loading form…</div>;
    return <FormSession key={JSON.stringify([formId, user?.uid])} formId={formId} user={user} />;
}

function FormSession({formId, user}: {formId:string; user:ReturnType<typeof useAuth>["user"]}) {
    const submitting=useRef(false);
    const requestId=useRef("");
    const [mine,setMine]=useState<MyResponse[]>([]);
    const [editing,setEditing]=useState<MyResponse|null>(null);
    const [accessError,setAccessError]=useState("");
    const [now,setNow]=useState(()=>new Date());
    useEffect(()=>{const timer=setInterval(()=>setNow(new Date()),10000);return ()=>clearInterval(timer);},[]);

    const [form, setForm] = useState<Form | null>(null);
    const [missing, setMissing] = useState(false);
    const [phase, setPhase] = useState<Phase>("loading");
    const [values, setValues] = useState<RendererValues>({});
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [globalError, setGlobalError] = useState("");

    useEffect(() => {
        if (!formId) return;
        let revision=0;
        let loadedVersion: number | null = null;
        const unsub = subscribeToForm(formId,async (data,gone)=>{
            const ticket=++revision;
            if (!data || gone) {setMissing(true);setPhase("unavailable");return;}
            if (loadedVersion===(data.version ?? 1)) {
                setForm(prev=>prev ? {...prev,submissionCount:data.submissionCount} : prev);
                return;
            }
            if (loadedVersion) {setAccessError("This form changed. Reload before continuing.");return;}
            try {
                const loaded=(data.restricted || (data.allowEditing && user)) ? await formAccess(data) : {...data,responses:[]};
                if (ticket!==revision) return;
                loadedVersion=loaded.version ?? 1;
                setMine(loaded.responses ?? []);
                setForm(loaded);setAccessError("");setMissing(false);
                setValues(Object.fromEntries(loaded.fields.filter(f=>f.defaultValue!=null).map(f=>[f.id,f.defaultValue!])));
                setPhase("ready");
            } catch (error) {
                if(ticket===revision){setAccessError(error instanceof Error ? error.message : "Cannot open form.");setPhase("unavailable");}
            }
        },()=>{revision++;setMissing(true);setPhase("unavailable");});
        return ()=>{revision++;unsub();};
    }, [formId, user]);
    const availability = form ? computeAvailability(form,now) : "draft";
    const open = availability === "open";
    const questions=editing?.fields ?? form?.fields ?? [];

    const setField = (fieldId: string, value: string | number | boolean | string[]) => {
        setValues(prev => ({ ...prev, [fieldId]: value }));
        setErrors(prev => (prev[fieldId] ? { ...prev, [fieldId]: "" } : prev));
    };

    const blurField = (fieldId: string) => {
        if (!form) return;
        const field = questions.find(f => f.id === fieldId);
        if (!field?.required) return;
        const errs = validateSubmission({fields:questions},values);
        setErrors(prev => ({ ...prev, [fieldId]: errs[fieldId] ?? "" }));
    };

    const handleSubmit = async (e?: React.FormEvent) => {
        e?.preventDefault();
        if (!form || submitting.current || phase!=="ready") return;
        const fieldErrors = validateSubmission({fields:questions}, values);
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(fieldErrors)) if (v) clean[k] = v;
        setErrors(clean);
        if (Object.keys(clean).length > 0) {
            setGlobalError("Please fix the highlighted fields.");
            return;
        }
        setGlobalError("");
        setPhase("submitting");
        try {
            submitting.current=true;
            requestId.current ||= crypto.randomUUID();
            await submitFormAnswers(formId, values,{requestId:requestId.current,version:form.version,editId:editing?.id ?? null,signedIn:!!user});
            setPhase("success");
        } catch (err) {
            if (err instanceof ApiError) {

                const typed = (err as ApiError & { fieldErrors?: Record<string, string> }).fieldErrors;
                if (typed) {
                    setErrors(typed);
                    setGlobalError("Please fix the highlighted fields.");
                    setPhase("ready");
                    return;
                }
                setGlobalError(err.message);
            } else {
                setGlobalError("Something went wrong. Please try again.");
            }
            setPhase("ready");
        } finally { submitting.current=false; }
    };

    if (phase === "loading") return (
        <div role="status" className="min-h-screen pt-32 flex flex-col items-center justify-center gap-4">
            <Loader2 size={40} className="animate-spin text-blue-500" aria-hidden="true" />
            <p className="text-gray-400 text-sm">Loading form…</p>
        </div>
    );

    if (accessError) return <div className="px-6 py-32 text-center text-white" role="alert">{accessError} <Link href="/forms" className="underline">All forms</Link></div>;
    if (missing || !form) return (
        <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4 text-center px-4">
            <ClipboardList size={40} className="text-gray-500" aria-hidden="true" />
            <h1 className="text-xl font-bold text-white">Form not found</h1>
            <p className="text-sm text-gray-400">This form may have been unpublished or removed.</p>
            <Link href="/forms" className="rounded-full bg-white/10 border border-white/10 px-5 py-2 text-sm font-semibold text-white hover:bg-white/20 transition-colors">
                Browse open forms
            </Link>
        </div>
    );

    if (phase === "success") return (
        <div className="min-h-[55vh] flex flex-col items-center justify-center gap-4 text-center px-4">
            <div className="response-confirmation" role="status">
                <CheckCircle2 size={48} aria-hidden="true" />
                <h1 className="text-2xl font-bold text-white">Response received!</h1>
                <p className="text-sm max-w-md">
                    {form.confirmationMessage || "Thanks — your submission has been recorded."}
                </p>
            </div>
            {(form.allowMultiple || form.allowEditing) && <button className="text-blue-300 underline" onClick={()=>window.location.reload()}>{form.allowMultiple?"Submit another response":"Return to edit"}</button>}
            <Link href="/forms" className="rounded-full bg-blue-500/20 border border-blue-500/40 px-5 py-2 text-sm font-semibold text-blue-300 hover:bg-blue-500/30 transition-colors">
                Back to forms
            </Link>
        </div>
    );

    if (!open) return (
        <div className="min-h-[55vh] flex flex-col items-center justify-center gap-4 text-center px-4">
            {availability === "not-yet-open"
                ? <CalendarClock size={40} className="text-amber-500" aria-hidden="true" />
                : <Lock size={40} className="text-gray-500" aria-hidden="true" />}
            <h1 className="text-xl font-bold text-white">{form.title}</h1>
            <p className="text-sm text-gray-400">{AVAILABILITY_MESSAGE[availability]}</p>
            <Link href="/forms" className="rounded-full bg-white/10 border border-white/10 px-5 py-2 text-sm font-semibold text-white hover:bg-white/20 transition-colors">
                Browse open forms
            </Link>
        </div>
    );

    return (
        <div className="mx-auto max-w-3xl px-4 pb-20 pt-28 sm:px-6">
            <Link href="/forms" className="inline-flex items-center gap-2 text-sm text-gray-400 hover:text-white transition-colors mb-6">
                <ArrowLeft size={16} aria-hidden="true" /> All forms
            </Link>

            <div className="mx-auto max-w-2xl">
                <div className="response-sheet rounded-3xl border border-white/10 bg-black/30 p-5 sm:p-8">
                    <form className="response-form" onSubmit={handleSubmit} noValidate>
                        <h1 className="response-title font-bold text-white">{form.title}</h1>
                        {form.description && <p className="response-description mt-2 text-sm whitespace-pre-wrap">{form.description}</p>}
                        {form.closesAt && (
                            <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-amber-400">
                                <CalendarClock size={13} aria-hidden="true" />
                                Deadline: {new Date(form.closesAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                            </p>
                        )}

                        <div className="response-rule my-6" aria-hidden="true" />

                        {mine.length>0 && <label className="block text-gray-300 mb-5">Your responses
                            <select className="block w-full rounded-xl p-3 bg-gray-900" value={editing?.id ?? ""} onChange={e=>{
                                const row=mine.find(s=>s.id===e.target.value) ?? null;
                                setEditing(row);setValues(row?.answers ?? {});setErrors({});setGlobalError("");requestId.current="";
                            }}><option value="">New response</option>{mine.map(s=><option key={s.id} value={s.id}>Edit · {new Date(s.submittedAt).toLocaleString()}</option>)}</select></label>}
                        {!editing && form.submissionLimit && form.submissionCount>=form.submissionLimit && <p role="status" className="text-amber-300">Submission limit reached.</p>}
                        <FormRenderer
                            form={{fields:questions,id:formId}}
                            values={values}
                            errors={errors}
                            onValueChange={setField}
                            onBlur={blurField}
                            disabled={phase !== "ready"}
                        />

                        {(globalError || Object.values(errors).some(Boolean)) && phase !== "error" && globalError && (
                            <div role="alert" className="response-alert mt-5 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
                                <AlertTriangle size={16} className="shrink-0" aria-hidden="true" />
                                {globalError}
                            </div>
                        )}

                        <button
                            type="submit"
                            className="response-submit btn btn-primary btn-lg mt-6 w-full gap-2"
                            aria-busy={phase === "submitting"}
                            disabled={phase !== "ready"}
                        >
                            {phase === "submitting"
                                ? <Loader2 size={17} className="motion-safe:animate-spin" aria-hidden="true" />
                                : <Send size={16} aria-hidden="true" />}
                            {phase === "submitting" ? "Submitting…" : editing?"Update response":"Submit response"}
                        </button>
                        {!user && (
                            <p className="mt-3 text-center text-xs text-gray-500">{form.allowMultiple ? "Sign in to link responses to your account." : "Sign in before submitting. One response per account."}</p>
                        )}
                    </form>
                </div>
            </div>
        </div>
    );
}
