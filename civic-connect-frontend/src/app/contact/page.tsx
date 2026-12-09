"use client";

import { useState } from "react";
import api from "@/lib/api";

export default function Contact() {
    const [form, setForm] = useState({ name: "", email: "", message: "" });
    const [submitting, setSubmitting] = useState(false);
    const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setStatusMessage(null);
        setSubmitting(true);

        try {
            await api.post("/auth/contact/", form);
            setStatusMessage({
                type: "success",
                text: "Thank you! Your message has been sent to our team.",
            });
            setForm({ name: "", email: "", message: "" });
        } catch (err) {
            console.error("Failed to send contact message", err);
            setStatusMessage({
                type: "error",
                text: "Could not send your message. Please check your details and try again.",
            });
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="max-w-xl mx-auto space-y-8">
            <div className="text-center space-y-2">
                <h1 className="text-4xl font-bold text-slate-800">Contact Us</h1>
                <p className="text-slate-600">
                    Have questions or suggestions? We&apos;d love to hear from you.
                </p>
            </div>

            <div className="bg-white p-8 rounded-xl shadow-lg border border-slate-100">
                {statusMessage && (
                    <div
                        className={`mb-6 p-3 rounded-lg text-sm text-center ${
                            statusMessage.type === "success"
                                ? "bg-green-100 text-green-700"
                                : "bg-red-100 text-red-700"
                        }`}
                    >
                        {statusMessage.text}
                    </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-6">
                    <div>
                        <label htmlFor="name" className="block text-sm font-medium text-slate-700 mb-1">
                            Full Name
                        </label>
                        <input
                            type="text"
                            id="name"
                            name="name"
                            required
                            value={form.name}
                            onChange={(e) => setForm({ ...form, name: e.target.value })}
                            className="w-full px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition"
                            placeholder="Enter your name"
                        />
                    </div>

                    <div>
                        <label htmlFor="email" className="block text-sm font-medium text-slate-700 mb-1">
                            Email Address
                        </label>
                        <input
                            type="email"
                            id="email"
                            name="email"
                            required
                            value={form.email}
                            onChange={(e) => setForm({ ...form, email: e.target.value })}
                            className="w-full px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition"
                            placeholder="example@abc.com"
                        />
                    </div>

                    <div>
                        <label htmlFor="message" className="block text-sm font-medium text-slate-700 mb-1">
                            Message
                        </label>
                        <textarea
                            id="message"
                            name="message"
                            rows={4}
                            required
                            value={form.message}
                            onChange={(e) => setForm({ ...form, message: e.target.value })}
                            className="w-full px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition"
                            placeholder="How can we help you?"
                        ></textarea>
                    </div>

                    <button
                        type="submit"
                        disabled={submitting}
                        className="w-full bg-blue-600 text-white px-6 py-3 rounded-lg font-semibold hover:bg-blue-700 transition shadow-md disabled:opacity-50"
                    >
                        {submitting ? "Sending..." : "Send Message"}
                    </button>
                </form>
            </div>

            <div className="text-center text-slate-500 text-sm">
                <p>
                    Or email us directly at{" "}
                    <a href="mailto:support@civicconnect.com" className="text-blue-600 hover:underline">
                        support@civicconnect.com
                    </a>
                </p>
            </div>
        </div>
    );
}
