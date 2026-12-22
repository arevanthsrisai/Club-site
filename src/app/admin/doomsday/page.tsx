"use client";

import { useEffect, useRef, useState } from 'react';
import { Archive, ArchiveRestore, ArrowUpRight, Fingerprint, ListRestart, UserRoundCheck, ShieldCheck, Database } from 'lucide-react';
import { getAuthHeaders } from '@/lib/authHeaders';
import { useSignOut } from '@/lib/auth';
import Link from '@/components/admin/Workspace';
import CollectionManager from '@/components/admin/CollectionManager';

const tools = [
    ['repair', 'Repair approval queue', 'Recreate missing requests for pending team members. Existing approvals stay untouched.', ListRestart],
    ['unverified', 'Archive unverified profiles', 'Check account verification with Firebase before moving profiles out of the student directory.', UserRoundCheck],
    ['archive', 'Archive student profiles', 'Remove up to 25 students from the directory. Authentication, media and registration history stay intact.', Archive],
    ['restore', 'Restore archived profiles', 'Return archived profiles to the directory without replacing any newer records.', ArchiveRestore],
    ['transfer', 'Transfer CTO access', 'Give a verified, active team member full control. You become an Activator and must sign in again.', Fingerprint],
] as const;
const collections = ['admins','users','pending_registrations','club_roles','events','gallery','resources','alumni','ex_core_members','registrations','invitations','attendance_records','forms','form_submissions','feedbacks','messages','audit_logs','settings'];
type Preview = {id:string; count:number; confirmation:string; expires:number; members:string[]};
const input = 'mt-2 w-full rounded-lg border border-white/25 bg-black/30 px-3 py-3 text-white';

export default function DoomsdayPage() {
    const signOut = useSignOut();
    const [selected,select] = useState(0);
    const [action,title,description] = tools[selected];
    const [email,setEmail] = useState('');
    const [confirmation,setConfirmation] = useState('');
    const [plan,setPlan] = useState<Preview | null>(null);
    const [notice,setNotice] = useState('');
    const [error,setError] = useState('');
    const [busy,setBusy] = useState(false);
    const [collection,setCollection] = useState('');
    const [remaining,setRemaining] = useState(0);
    const confirmationField = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (!plan) return;
        const update = () => setRemaining(Math.max(0, Math.ceil((plan.expires - Date.now()) / 1000)));
        update();
        confirmationField.current?.focus();
        const timer = window.setInterval(update, 1000);
        return () => window.clearInterval(timer);
    }, [plan]);
    const lock = useRef(false);
    const panel = useRef<HTMLHeadingElement>(null);
    function reset() { setPlan(null); setConfirmation(''); setError(''); setNotice(''); }
    async function submit(e:React.FormEvent) {
        e.preventDefault();
        if (lock.current) return;
        if (plan && (plan.expires <= Date.now() || confirmation !== plan.confirmation)) {
            reset(); setError('This confirmation is no longer valid. Preview the change again.'); return;
        }
        lock.current = true;
        setBusy(true); setError(''); setNotice('');
        try {
            const headers = await getAuthHeaders();
            if (!headers) throw new Error();
            const payload = plan ? {step:'apply',id:plan.id,confirmation} : {step:'preview',action,email: action === 'transfer' ? email : undefined};
            const response = await fetch('/api/admin/maintenance',{method:'POST', headers:{...headers,'Content-Type':'application/json'}, body:JSON.stringify(payload)});
            const data = await response.json();
            if (!response.ok) { reset(); setError(data.error || 'Review the activity log before retrying.'); return; }
            if (!plan) { setRemaining(Math.max(0, Math.ceil((data.expires-Date.now())/1000))); setPlan(data); return; }
            reset(); setEmail(''); setNotice(`${title}: ${data.count} processed. Recorded in the activity log.`);
            if (action === 'transfer' && await signOut()) window.location.replace('/auth/login');
        } catch { reset(); setError('Connection lost. Check the activity log before starting another review.'); }
        finally { lock.current = false; setBusy(false); }
    }
    return <div className="mx-auto max-w-6xl space-y-7 text-white">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-6">
            <div><p className="flex items-center gap-2 text-sm text-amber-300"><ShieldCheck size={17}/> CTO access only</p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">Doomsday</h1>
            <p className="mt-2 max-w-xl text-slate-300">Review each change before applying it. You need to have signed in within the last five minutes.</p></div>
            <Link href="~/logs" className="btn btn-md btn-secondary">Activity log <ArrowUpRight size={16}/></Link>
        </header>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(16rem,2fr)_minmax(0,3fr)]">
            <section aria-label="Maintenance actions" className="grid gap-1 rounded-2xl border border-white/10 bg-white/[.02] p-2">
                {tools.map(([key,label,,Icon],index) => <button key={key} type="button" disabled={busy} aria-pressed={index===selected}
                    onClick={()=>{reset(); select(index);setEmail('');panel.current?.focus();}}
                    className={`flex min-h-12 items-center gap-3 rounded-xl px-3 py-3 text-left font-medium transition-colors ${index===selected?'bg-blue-500/15 text-blue-200':'text-slate-300 hover:bg-white/5'}`}>
                    <Icon className="shrink-0" size={19}/>{label}</button>)}
            </section>
            <form onSubmit={submit} className="min-w-0 space-y-5 rounded-2xl border border-white/15 bg-[#10131a] p-5 sm:p-7">
                <div><p className="mb-3 text-sm font-medium text-blue-300">{plan?'02  /  Confirm change':'01  /  Review scope'}</p>
                <h2 ref={panel} tabIndex={-1} className="text-xl font-semibold">{title}</h2><p className="mt-2 text-sm leading-6 text-slate-300">{description}</p></div>
                {action==='transfer' && <label className="block">Successor’s email<input type="email" autoComplete="off" required disabled={!!plan || busy} value={email} className={input} onChange={e=>setEmail(e.target.value)}/></label>}
                {plan && <div className="space-y-4">
                    <p role="status" className="rounded-lg border border-amber-300/25 bg-amber-500/5 p-3 text-amber-200">{plan.count} affected · Review expires at {new Date(plan.expires).toLocaleTimeString()}</p>
                    {remaining > 0 ? <div className="space-y-2">
                        <div className="flex flex-wrap justify-between gap-2 text-sm text-slate-300"><span>Confirmation window</span><span role="timer" className="tabular-nums">{remaining}s left</span></div>
                        <progress className="block h-1.5 w-full accent-amber-400" aria-label="Seconds remaining" max={120} value={remaining}/>
                    </div> : <p role="alert" className="text-amber-200">Preview expired. Nothing has been applied. Cancel and preview again.</p>}
                    <details><summary className="cursor-pointer py-2">Affected account IDs</summary><ul className="max-h-40 overflow-auto break-all font-mono text-xs leading-6">{plan.members.map(id=><li key={id}>{id}</li>)}</ul></details>
                    <label className="block break-words">Type <strong className="select-all break-all text-amber-200">{plan.confirmation}</strong> to confirm<input ref={confirmationField} disabled={!remaining || busy} required autoComplete="off" spellCheck={false} className={input} value={confirmation} onChange={e=>setConfirmation(e.target.value)}/></label>
                </div>}
                {error && <p role="alert" className="text-red-300">{error} <Link href="/auth/login" className="underline">Sign in again</Link></p>}
                {notice && <p role="status" className="text-emerald-300">{notice}</p>}
                <div className="flex flex-wrap gap-3"><button disabled={busy || (!!plan && (!remaining || plan.confirmation !== confirmation))} className={`min-h-11 rounded-lg px-5 font-semibold text-white disabled:opacity-50 ${plan?'bg-red-700 hover:bg-red-600':'bg-blue-700 hover:bg-blue-600'}`}>
                    {busy?'Checking…':plan?'Apply change':'Preview impact'}</button>{plan && <button type="button" disabled={busy} onClick={reset} className="min-h-11 rounded-lg border border-white/20 px-4 hover:bg-white/10">Cancel</button>}</div>
                <p className="text-xs leading-5 text-slate-400">Previews scan up to 100 records and select at most 25. Nothing is permanently deleted. Archiving does not disable sign-in.</p>
            </form>
        </div>
        <section className="border-t border-white/10 pt-6"><h2 className="flex items-center gap-2 text-lg font-semibold"><Database size={19}/> Inspect data</h2>
            <p className="mt-1 text-sm text-slate-400">Read-only. Use each section’s own editor to change records.</p>
            <div className="mt-4 grid gap-2 sm:grid-cols-3 xl:grid-cols-4">{collections.map(name=><button className="flex min-h-11 items-center justify-between rounded-lg border border-white/10 px-3 text-left text-sm capitalize text-slate-200 hover:bg-white/10" key={name} onClick={()=>setCollection(name)}>{name.replaceAll('_',' ')}<ArrowUpRight size={15}/></button>)}</div>
        </section>
        {collection && <CollectionManager collectionName={collection} onClose={()=>setCollection('')}/>}
    </div>;
}
