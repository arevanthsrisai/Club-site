"use client";

/**
 * Renders a form's fields for a respondent. Shared by /forms/[id] (public
 * submission) and the admin builder's live preview, so previews match the
 * public experience exactly. Values are held as: string (text/choice/date),
 * number, boolean (checkbox) and string[] (multiChoice).
 */
import { useId, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { AlertCircle, Asterisk, CalendarDays } from "lucide-react";
import {searchFormStudents} from "@/services/forms";
import { FORM_LIMITS, visibleFields, parseAttachment } from "@/lib/forms";
import type { SubmissionErrors } from "@/lib/forms";
import type { Form, FormField } from "@/types/forms";

export type RendererValues = Record<string, string | number | boolean | string[]>;

interface FormRendererProps {
    form: Pick<Form, "fields"> & {id?:string};
    values: RendererValues;
    errors: SubmissionErrors;
    onValueChange: (fieldId: string, value: string | number | boolean | string[]) => void;
    onBlur?: (fieldId: string) => void;
    /** In preview mode, submits are disabled and buttons are not rendered. */
    disabled?: boolean;
}

export default function FormRenderer({ form, values, errors, onValueChange, onBlur, disabled }: FormRendererProps) {
    const reduceMotion = useReducedMotion();
    const fields = visibleFields(form.fields,values);
    const required = fields.filter(field => field.required && field.type !== 'section');
    const answered = required.filter(field => {
        const value = values[field.id];
        if (Array.isArray(value)) return value.length > 0;
        if (typeof value === 'boolean') return value;
        return value != null && String(value).trim() !== '';
    }).length;
    return (
        <div className="question-list space-y-6" role="group" aria-label="Form fields">
            {required.length > 1 && (
                <div className="answer-progress" data-complete={answered === required.length}>
                    <label>
                        <span>Required questions answered</span>
                        <span className="answer-count" key={`${answered}/${required.length}`}>
                            {answered} / {required.length}
                        </span>
                        <progress className="sr-only" max={required.length} value={answered} />
                    </label>
                    <div aria-hidden="true">
                        <motion.span
                            initial={false}
                            animate={{ scaleX: answered / required.length }}
                            transition={{ duration: reduceMotion ? 0 : 0.32, ease: [0.2, 0.8, 0.25, 1] }}
                        />
                    </div>
                </div>
            )}
            {fields.map(field => field.type === "section" ? <div className="border-t border-white/20 pt-5" key={field.id}><h2 className="text-xl font-bold text-white break-words">{field.label}</h2><p className="text-sm text-gray-400">{field.helpText}</p></div> : (
                <FieldInput
                    key={field.id}
                    formId={form.id} field={field}
                    value={values[field.id]}
                    error={errors[field.id]}
                    onChange={v => onValueChange(field.id, v)}
                    onBlur={onBlur ? () => onBlur(field.id) : undefined}
                    disabled={disabled}
                />
            ))}
        </div>
    );
}

function FieldInput({
    formId, field, value, error, onChange, onBlur, disabled,
}: {
    formId?:string;
    field: FormField;
    value: string | number | boolean | string[] | undefined;
    error: string | undefined;
    onChange: (v: string | number | boolean | string[]) => void;
    onBlur?: () => void;
    disabled?: boolean;
}) {
    const id = useId();
    const [term,setTerm]=useState("");
    const [notice,setNotice]=useState("");
    const [students,setStudents]=useState<Awaited<ReturnType<typeof searchFormStudents>>>([]);
    const errId = `${id}-err`;
    const helpId = `${id}-help`;
    const describedBy = [error && errId, field.helpText && helpId, notice && `${id}-notice`]
        .filter(Boolean).join(" ") || undefined;

    const shell = "answer-control w-full rounded-xl bg-white/5 border border-white/10 px-4 py-3 text-white placeholder:text-gray-500 focus:outline-none focus:border-blue-500/70 focus:ring-1 focus:ring-blue-500/40 disabled:opacity-50 transition-colors";
    const inputProps = {
        id,
        disabled,
        "aria-invalid": error ? true : undefined,
        "aria-required": field.required || undefined,
        "aria-describedby": describedBy,
        onBlur,
    } as const;

    return (
        <div className="answer-field" data-invalid={!!error}>
            <label id={`${id}-label`} htmlFor={field.type === "multiChoice" ? undefined : id} className="answer-label block text-sm font-semibold mb-1.5">
                {field.label}
                {field.required && <span className="text-red-400 ml-1 inline-flex items-center" title="Required"><Asterisk size={14} aria-label="required" /></span>}
            </label>
            {field.helpText && <p id={helpId} className="answer-help mb-2">{field.helpText}</p>}

            {field.type === "time" && <input {...inputProps} type="time" className={shell} value={String(value ?? "")} onChange={e=>onChange(e.target.value)}/>}
            {field.type === "student" && <div className="space-y-2">
                <input {...inputProps} type="search" placeholder="Student name or roll number" className={shell} value={term} onChange={e=>{setTerm(e.target.value);setStudents([]);onChange("");}}/>
                <button type="button" disabled={disabled || term.trim().length<2} className="rounded-lg bg-blue-600 px-3 py-2 text-white disabled:opacity-50" onClick={async()=>{
                    setNotice("Searching…");
                    try {if (!formId) {setNotice("Search is available on the published form.");return;} const list=await searchFormStudents(formId,term);setStudents(list);setNotice(list.length?"":"No matching students.");}
                    catch {setNotice("Sign in to search, or try again later.");}
                }}>Find student</button>
                {value && <p className="text-sm text-blue-300 break-all">Selected: {String(value)}</p>}
                {students.map(s=><button className="block w-full rounded-lg bg-white/10 p-3 text-left text-white" disabled={disabled} type="button" key={s.uid} onClick={()=>{setTerm(`${s.displayName} · ${s.rollNo}`);onChange(s.uid);setStudents([]);}}>{s.displayName} · {s.rollNo}</button>)}
            </div>}
            {field.type === "file" && <div>
                <input {...inputProps} className={shell} type="file" accept=".pdf,.png" onChange={async e=>{
                    const file=e.target.files?.[0];onChange("");setNotice("");
                    if (!file) return;
                    if (file.size>131072) {setNotice("File too large. Maximum 128 KiB.");return;}
                    try {
                        const bytes=new Uint8Array(await file.arrayBuffer());
                        let binary="";for(const byte of bytes) binary+=String.fromCharCode(byte);
                        const attachment=JSON.stringify({name:file.name.replace(/[^\w .()-]/g,"_"),base64:btoa(binary)});
                        if (parseAttachment(attachment)) onChange(attachment);else setNotice("Select a valid PDF or PNG with a short filename.");
                    } catch {setNotice("File unreadable. Please select it again.");}
                }}/>
                <p className="text-sm text-gray-400">PDF or PNG, 128 KiB maximum. {parseAttachment(value)?.name}</p>
            </div>}
            {notice && <p id={`${id}-notice`} className="answer-notice mt-2 text-sm text-amber-300" role="status">{notice}</p>}
            {field.type === "shortText" && (
                <input
                    {...inputProps}
                    type="text"
                    className={shell}
                    placeholder={field.placeholder || ""}
                    maxLength={FORM_LIMITS.answerShortText.max}
                    value={typeof value === "string" ? value : ""}
                    onChange={e => onChange(e.target.value)}
                />
            )}
            {field.type === "longText" && (
                <textarea
                    {...inputProps}
                    className={`${shell} min-h-32 resize-y`}
                    placeholder={field.placeholder || ""}
                    maxLength={FORM_LIMITS.answerLongText.max}
                    value={typeof value === "string" ? value : ""}
                    onChange={e => onChange(e.target.value)}
                />
            )}
            {field.type === "email" && (
                <input
                    {...inputProps}
                    type="email"
                    className={shell}
                    placeholder={field.placeholder || "you@example.com"}
                    maxLength={200}
                    value={typeof value === "string" ? value : ""}
                    onChange={e => onChange(e.target.value)}
                />
            )}
            {field.type === "phone" && (
                <input
                    {...inputProps}
                    type="tel"
                    className={shell}
                    placeholder={field.placeholder || "+91 98765 43210"}
                    maxLength={20}
                    value={typeof value === "string" ? value : ""}
                    onChange={e => onChange(e.target.value)}
                />
            )}
            {field.type === "number" && (
                <input
                    {...inputProps}
                    type="number"
                    className={shell}
                    placeholder={field.placeholder || ""}
                    min={field.min ?? undefined}
                    max={field.max ?? undefined}
                    value={typeof value === "number" || (typeof value === "string" && value !== "") ? String(value ?? "") : ""}
                    onChange={e => onChange(e.target.value === "" ? "" : Number(e.target.value))}
                />
            )}
            {field.type === "date" && (
                <div className="relative cursor-pointer" onClick={e => {
                    e.currentTarget.querySelector<HTMLInputElement>('input[type="date"]')?.showPicker?.();
                }}>
                    <input
                        {...inputProps}
                        type="date"
                        className={`${shell} pl-10`}
                        value={typeof value === "string" ? value : ""}
                        onChange={e => onChange(e.target.value)}
                    />
                    <button
                        type="button"
                        onClick={e => {
                            e.stopPropagation();
                            e.currentTarget.parentElement?.querySelector<HTMLInputElement>('input[type="date"]')?.showPicker?.();
                        }}
                        aria-label="Open date picker"
                        className="absolute left-3 top-1/2 -translate-y-1/2 p-1 text-gray-500 hover:text-white transition-colors"
                    >
                        <CalendarDays size={18} aria-hidden="true" />
                    </button>
                </div>
            )}
            {(field.type === "singleChoice" || field.type === "dropdown") && (
                <select
                    {...inputProps}
                    className={`${shell} cursor-pointer`}
                    value={typeof value === "string" ? value : ""}
                    onChange={e => onChange(e.target.value)}
                >
                    <option value="" className="bg-gray-900 text-gray-400">{field.placeholder || "Select an option…"}</option>
                    {field.options?.map(opt => (
                        <option key={opt} value={opt} className="bg-gray-900 text-white">{opt}</option>
                    ))}
                </select>
            )}
            {field.type === "multiChoice" && (
                <fieldset className="space-y-2" aria-labelledby={`${id}-label`} aria-describedby={describedBy} aria-invalid={error ? true : undefined}>
                    {field.options?.map(opt => {
                        const checked = Array.isArray(value) && value.includes(opt);
                        return (
                            <label key={opt} className="answer-choice flex items-center gap-3 rounded-xl bg-white/5 border border-white/10 px-4 py-2.5 cursor-pointer hover:bg-white/10 transition-colors">
                                <input
                                    type="checkbox"
                                    className="h-4 w-4 accent-blue-500"
                                    checked={checked}
                                    disabled={disabled}
                                    onChange={e => {
                                        const arr = Array.isArray(value) ? [...value] : [];
                                        if (e.target.checked) {
                                            if (!arr.includes(opt)) arr.push(opt);
                                        } else {
                                            const idx = arr.indexOf(opt);
                                            if (idx >= 0) arr.splice(idx, 1);
                                        }
                                        onChange(arr);
                                    }}
                                />
                                <span className="text-sm text-gray-200">{opt}</span>
                            </label>
                        );
                    })}
                </fieldset>
            )}
            {(field.type === "checkbox" || field.type === "terms") && (
                <label className="answer-choice flex items-start gap-3 rounded-xl bg-white/5 border border-white/10 px-4 py-3 cursor-pointer hover:bg-white/10 transition-colors">
                    <input
                        {...inputProps}
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 accent-blue-500"
                        checked={value === true}
                        onChange={e => onChange(e.target.checked)}
                    />
                    <span className="text-sm text-gray-300">
                        {field.label}
                    </span>
                </label>
            )}

            {error && (
                <p id={errId} role="alert" className="answer-error flex items-start gap-1.5 mt-2">
                    <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                    {error}
                </p>
            )}
        </div>
    );
}
