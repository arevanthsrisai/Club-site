"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { saveMessage } from "@/services/messages";
import { auth } from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import { Mail, MapPin, Send, Loader2, CheckCircle, AlertCircle, ArrowRight } from "lucide-react";

export default function ContactPage() {
    // Signed-in visitors have nothing to sign up for, so the prompt is hidden.
    // Only the auth session is observed here — no profile/tenure reads.
    const [signedIn, setSignedIn] = useState(false);
    useEffect(() => onAuthStateChanged(auth, u => setSignedIn(!!u)), []);
    const [formData, setFormData] = useState({
        name: "",
        email: "",
        subject: "",
        message: ""
    });
    const [loading, setLoading] = useState(false);
    const [status, setStatus] = useState<'idle' | 'success' | 'error'>('idle');
    const [errorMessage, setErrorMessage] = useState("Failed to send message. Please try again later.");

    const sendAnother = useRef<HTMLButtonElement>(null);
    const nameField = useRef<HTMLInputElement>(null);
    const sent = useRef(false);
    useEffect(() => {
        if (status === 'success') {
            sent.current = true;
            sendAnother.current?.focus();
        } else if (sent.current) {
            sent.current = false;
            nameField.current?.focus();
        }
    }, [status]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setStatus('idle');

        // Client-side rate limiting: 60-second cooldown between submissions
        let lastSubmission: string | null = null;
        try { lastSubmission = localStorage.getItem('relu_contact_last_sent'); } catch { /* Storage disabled */ }
        if (lastSubmission) {
            const elapsed = Date.now() - parseInt(lastSubmission, 10);
            if (elapsed < 60000) {
                const remaining = Math.ceil((60000 - elapsed) / 1000);
                setErrorMessage(`Please wait ${remaining}s before sending another message.`);
                setStatus('error');
                setLoading(false);
                return;
            }
        }

        // Field length validation
        if (formData.name.length > 100 || formData.subject.length > 200 || formData.message.length > 2000) {
            setErrorMessage("Your message exceeds the allowed length (name ≤ 100, subject ≤ 200, message ≤ 2000 characters).");
            setStatus('error');
            setLoading(false);
            return;
        }

        try {
            await saveMessage(formData);
            try { localStorage.setItem('relu_contact_last_sent', Date.now().toString()); } catch { /* Storage disabled */ }
            setStatus('success');
            setFormData({ name: "", email: "", subject: "", message: "" });
        } catch (error) {
            console.error(error);
            setErrorMessage("Failed to send message. Please try again later.");
            setStatus('error');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-screen pt-32 md:pt-36 pb-20 px-4">
            <div className="max-w-6xl mx-auto">
                {/* Header */}
                <div className="mb-10 text-center sm:mb-14">
                    <h1 className="public-title mb-4">
                        Get in Touch
                    </h1>
                    <p className="text-base sm:text-lg text-gray-400 max-w-2xl mx-auto leading-relaxed">
                        Questions about events, workshops or joining the club? Send us a message below or email us directly.
                    </p>
                </div>

                <div className="contact-grid grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-12">
                    {/* Contact Info */}
                    <div className="space-y-6">
                        {/* Info Cards */}
                        <div className="space-y-6">
                            <div className="flex items-start gap-3 p-4 sm:gap-5 sm:p-6 surface">
                                <div className="size-10 shrink-0 bg-blue-500/20 rounded-xl flex items-center justify-center text-blue-400 ">
                                    <Mail size={24} />
                                </div>
                                <div>
                                    <h2 className="text-xl font-bold text-white mb-1">Email Us</h2>
                                    <p className="text-gray-400 mb-2">For general inquiries and support</p>
                                    <div className="flex flex-col gap-1">
                                        <a href="mailto:reluavv@gmail.com" className="text-blue-400 hover:text-blue-300 text-sm sm:text-base font-mono [overflow-wrap:anywhere]">reluavv@gmail.com</a>
                                        <a href="mailto:reluclub@av.amrita.edu" className="text-blue-400 hover:text-blue-300 text-sm sm:text-base font-mono [overflow-wrap:anywhere]">reluclub@av.amrita.edu</a>
                                    </div>
                                </div>
                            </div>

                            <div className="flex items-start gap-3 p-4 sm:gap-5 sm:p-6 surface">
                                <div className="size-10 shrink-0 bg-purple-500/20 rounded-xl flex items-center justify-center text-purple-400 ">
                                    <MapPin size={24} />
                                </div>
                                <div>
                                    <h2 className="text-xl font-bold text-white mb-1">Visit Us</h2>
                                    <p className="text-gray-400">
                                        ReLU, Technical Club<br />
                                        Amrita Vishwa Vidyapeetham<br />
                                        Amaravathi Campus<br />
                                        Andhra Pradesh, India
                                    </p>
                                </div>
                            </div>
                        </div>

                        {/* Sign-up prompt — only for visitors who are not signed in */}
                        {!signedIn && (
                            <div className="p-5 sm:p-6 rounded-2xl bg-gradient-to-br from-blue-900/20 to-purple-900/20 border border-white/10">
                                <h2 className="text-2xl font-bold text-white mb-4">Join the Community</h2>
                                <p className="text-gray-400 mb-6">
                                    Create an account with your college email to register for events and workshops.
                                </p>
                                <Link
                                    href="/auth/signup"
                                    className="inline-flex items-center gap-2 text-white font-bold bg-white/10 hover:bg-white/20 px-4 py-2 rounded-lg transition-colors"
                                >
                                    Get Started <ArrowRight size={16} />
                                </Link>
                            </div>
                        )}
                    </div>

                    {/* Contact Form */}
                    <div className="surface relative self-start p-4 sm:p-7 lg:p-8">

                        {/* Status Overlays */}
                        {status === 'success' && (
                            <div className="flex min-h-72 flex-col items-center justify-center text-center" role="status">
                                <CheckCircle size={64} className="text-green-500 mb-6" />
                                <h2 className="text-2xl font-bold text-white mb-2">Message Sent!</h2>
                                <p className="text-gray-400 mb-8">We&apos;ve received your message and will get back to you shortly.</p>
                                <button
                                    ref={sendAnother}
                                    onClick={() => setStatus('idle')}
                                    className="px-6 py-2 bg-white/10 hover:bg-white/20 rounded-full text-white font-bold transition-colors"
                                >
                                    Send Another
                                </button>
                            </div>
                        )}

                        <form hidden={status === 'success'} aria-label="Contact the club" aria-busy={loading} onSubmit={handleSubmit} className="space-y-6">
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-5">
                                <div className="space-y-2">
                                    <label htmlFor="contact-name" className="text-sm font-bold text-gray-400 uppercase tracking-wider">Name</label>
                                    <input
                                        id="contact-name" ref={nameField} autoComplete="name"
                                        type="text"
                                        required
                                        maxLength={100}
                                        className="input text-base"
                                        placeholder="Your full name"
                                        value={formData.name}
                                        onChange={e => setFormData({ ...formData, name: e.target.value })}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <label htmlFor="contact-email" className="text-sm font-bold text-gray-400 uppercase tracking-wider">Email</label>
                                    <input
                                        id="contact-email" autoComplete="email"
                                        type="email"
                                        required
                                        className="input text-base"
                                        placeholder="you@example.com"
                                        value={formData.email}
                                        onChange={e => setFormData({ ...formData, email: e.target.value })}
                                    />
                                </div>
                            </div>

                            <div className="space-y-2">
                                <label htmlFor="contact-subject" className="text-sm font-bold text-gray-400 uppercase tracking-wider">Subject</label>
                                <input
                                    id="contact-subject"
                                    type="text"
                                    required
                                    maxLength={200}
                                    className="input text-base"
                                    placeholder="What's this about?"
                                    value={formData.subject}
                                    onChange={e => setFormData({ ...formData, subject: e.target.value })}
                                />
                            </div>

                            <div className="space-y-2">
                                <label htmlFor="contact-message" className="text-sm font-bold text-gray-400 uppercase tracking-wider">Message</label>
                                <textarea
                                    id="contact-message"
                                    required
                                    rows={5}
                                    maxLength={2000}
                                    className="input text-base resize-y"
                                    placeholder="Tell us about it..."
                                    value={formData.message}
                                    onChange={e => setFormData({ ...formData, message: e.target.value })}
                                />
                            </div>

                            {status === 'error' && (
                                <div role="alert" className="p-4 bg-red-500/10 border border-red-500/30 rounded-xl flex items-center gap-3 text-red-400 text-sm">
                                    <AlertCircle size={18} className="shrink-0" />
                                    {errorMessage}
                                </div>
                            )}

                            <button
                                type="submit"
                                disabled={loading}
                                className="btn btn-primary btn-lg w-full group"
                            >
                                {loading ? (
                                    <><Loader2 aria-hidden="true" className="animate-spin" /> Sending…</>
                                ) : (
                                    <>
                                        Send Message <Send size={18} className="group-hover:translate-x-1 transition-transform" />
                                    </>
                                )}
                            </button>
                        </form>
                    </div>
                </div>
            </div>
        </div>
    );
}
