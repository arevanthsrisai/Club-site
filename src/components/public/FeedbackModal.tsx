"use client";

import Modal from "@/components/ui/Modal";

import { useState } from "react";
import { X, Loader2, Star } from "lucide-react";
import { submitFeedback } from "@/lib/api";
import { Feedback } from "@/types";

interface FeedbackModalProps {
    eventId: string;
    onClose: () => void;
    onSuccess: () => void;
}

const MATRIX_QUESTIONS = [
    { key: "content", label: "Content" },
    { key: "activities", label: "Activities" },
    { key: "interaction", label: "Interaction" },
    { key: "organization", label: "Organization/Management" },
    { key: "enjoyment", label: "Enjoyment" },
    { key: "knowledgeable", label: "Knowledgeable" },
];

export default function FeedbackModal({ eventId, onClose, onSuccess }: FeedbackModalProps) {
    const [overallRating, setOverallRating] = useState(0);
    const [matrixRatings, setMatrixRatings] = useState<Record<string, number>>({});
    const [opinion, setOpinion] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const handleMatrixChange = (key: string, value: number) => {
        setMatrixRatings(prev => ({ ...prev, [key]: value }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError("");
        setLoading(true);

        try {
            await submitFeedback({
                eventId,
                overallRating,
                matrixRatings: matrixRatings as Feedback["matrixRatings"],
                opinion,
            });
            onSuccess();
            onClose();
        } catch (e: any) {
            console.error(e);
            setError(e.message || "Failed to submit feedback.");
        } finally {
            setLoading(false);
        }
    };

    const isFormValid = overallRating > 0 &&
        Object.keys(matrixRatings).length === MATRIX_QUESTIONS.length &&
        opinion.trim().length > 0;

    return (
        <Modal label="Event feedback" onDismiss={() => { if (!loading) onClose(); }}>
            <div className="bg-[#0a0a0a] border border-white/10 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto relative shadow-2xl">
                <button onClick={onClose} aria-label="Close feedback form" className="absolute top-2 right-2 p-3 text-gray-300 hover:text-white z-10"><X size={20} /></button>

                <div className="p-4 pt-16 sm:px-8 sm:pb-8">
                    <h2 className="text-2xl font-bold mb-2">Event Feedback</h2>
                    <p className="text-gray-400 text-sm mb-8">Please take a moment to rate your experience.</p>

                    <form onSubmit={handleSubmit} className="space-y-8">
                        {/* Overall Rating */}
                        <div>
                            <label className="block text-sm font-bold text-gray-300 mb-3">Overall Rating</label>
                            <div className="flex gap-1" role="group" aria-label="Overall rating">
                                {[1, 2, 3, 4, 5].map((star) => (
                                    <button
                                        key={star}
                                        type="button"
                                        onClick={() => setOverallRating(star)}
                                        aria-label={`Rate ${star} out of 5`}
                                        aria-pressed={overallRating === star}
                                        className={`p-1.5 rounded-full transition-colors ${overallRating >= star ? 'text-yellow-400 scale-110' : 'text-gray-400 hover:text-white'}`}
                                    >
                                        <Star size={32} fill={overallRating >= star ? "currentColor" : "none"} />
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Matrix Grid */}
                        <div>
                            <label className="block text-sm font-bold text-gray-300 mb-4">How would you rate the following aspects?</label>
                            <div className="space-y-4">
                                <div className="grid grid-cols-5 sm:grid-cols-6 gap-1 text-xs text-gray-500 text-center font-bold uppercase mb-2">
                                    <div className="hidden sm:block text-left col-span-1"></div>
                                    <div>Poor</div>
                                    <div>Fair</div>
                                    <div>Ok</div>
                                    <div>Good</div>
                                    <div><span className="sm:hidden">Best</span><span className="hidden sm:inline">Excellent</span></div>
                                </div>
                                {MATRIX_QUESTIONS.map((q) => (
                                    <div key={q.key} className="grid grid-cols-5 sm:grid-cols-6 gap-1 items-center py-2 border-b border-white/5">
                                        <div className="col-span-full sm:col-span-1 text-sm text-gray-300 font-medium">{q.label}</div>
                                        {[1, 2, 3, 4, 5].map((val) => (
                                            <div key={val} className="flex justify-center">
                                                <input
                                                    type="radio"
                                                    name={q.key}
                                                    value={val}
                                                    checked={matrixRatings[q.key] === val}
                                                    onChange={() => handleMatrixChange(q.key, val)}
                                                    aria-label={`${q.label}: ${val} of 5`}
                                                    className="w-6 h-6 accent-blue-500 cursor-pointer"
                                                />
                                            </div>
                                        ))}
                                    </div>
                                ))}
                            </div>
                        </div>

                        {/* Opinion */}
                        <div>
                            <label htmlFor="event-opinion" className="block text-sm font-bold text-gray-300 mb-2">Your opinion on today&apos;s event</label>
                            <textarea id="event-opinion" required
                                value={opinion}
                                onChange={(e) => setOpinion(e.target.value)}
                                className="w-full bg-white/5 border border-white/10 rounded-xl p-4 min-h-[100px] text-white focus:border-blue-500 outline-none"
                                placeholder="Share your thoughts..."
                            />
                        </div>

                        {error && <p role="alert" className="text-red-300">{error}</p>}
                        <button
                            type="submit"
                            disabled={loading || !isFormValid}
                            className="w-full py-4 rounded-xl bg-blue-600 hover:bg-blue-500 font-bold disabled:opacity-50 flex items-center justify-center gap-2 text-lg"
                        >
                            {loading ? <Loader2 aria-label="Submitting" className="animate-spin" /> : "Submit Feedback"}
                        </button>
                    </form>
                </div>
            </div>
        </Modal>
    );
}
