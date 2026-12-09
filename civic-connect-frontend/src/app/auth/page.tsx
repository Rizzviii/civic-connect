"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import axios from "axios";
import api, { getAuthSession, setAuthSession } from "@/lib/api";
import { motion } from "framer-motion";

interface BackendErrorData {
    detail?: string;
    code?: string;
    email?: string;
    username?: string[];
    password?: string[];
    role?: string[];
    non_field_errors?: string[];
}

interface LoginResponse {
    access: string;
    refresh: string;
    role: string;
    username: string;
    is_email_verified?: boolean;
}

interface RegisterResponse {
    email: string;
    verification_required: boolean;
    email_sent: boolean;
}

export default function AuthPage() {
    const router = useRouter();
    const [isLogin, setIsLogin] = useState(true);
    const [formData, setFormData] = useState({
        username: "",
        email: "",
        password: "",
        confirmPassword: "",
    });
    const [role, setRole] = useState("USER");
    const [errors, setErrors] = useState<{ [key: string]: string }>({});
    const [generalError, setGeneralError] = useState("");
    const [successMessage, setSuccessMessage] = useState("");

    // Email verification step. When pendingEmail is set, the form is replaced
    // by the "enter the six-digit code" panel.
    const [pendingEmail, setPendingEmail] = useState("");
    const [verificationCode, setVerificationCode] = useState("");
    const [verifying, setVerifying] = useState(false);
    const [notice, setNotice] = useState("");

    useEffect(() => {
        const { token, role: storedRole } = getAuthSession();
        if (token && storedRole) {
            router.replace(`/dashboard/${storedRole.toLowerCase()}`);
        }
    }, [router]);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
        if (errors[e.target.name]) {
            setErrors({ ...errors, [e.target.name]: "" });
        }
    };

    const validate = () => {
        const newErrors: { [key: string]: string } = {};
        let isValid = true;

        if (!formData.username.trim()) {
            newErrors.username = "Username is required";
            isValid = false;
        }

        if (!formData.password) {
            newErrors.password = "Password is required";
            isValid = false;
        } else if (!isLogin && formData.password.length < 8) {
            newErrors.password = "Password must be at least 8 characters";
            isValid = false;
        }

        if (!isLogin) {
            if (!formData.email.trim()) {
                newErrors.email = "Email is required";
                isValid = false;
            } else if (!/\S+@\S+\.\S+/.test(formData.email)) {
                newErrors.email = "Email is invalid (must contain @)";
                isValid = false;
            }

            if (formData.password !== formData.confirmPassword) {
                newErrors.confirmPassword = "Passwords do not match";
                isValid = false;
            }
        }

        setErrors(newErrors);
        return isValid;
    };

    const finishLogin = (data: LoginResponse) => {
        setAuthSession(data.access, data.refresh, data.role, data.username);
        setSuccessMessage("Login Successful! Redirecting...");
        setTimeout(() => router.push(`/dashboard/${data.role.toLowerCase()}`), 600);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setGeneralError("");
        setSuccessMessage("");
        setNotice("");

        if (!validate()) return;

        try {
            if (isLogin) {
                const response = await api.post<LoginResponse>("/auth/login/", {
                    username: formData.username,
                    password: formData.password,
                });
                finishLogin(response.data);
            } else {
                const registration = await api.post<RegisterResponse>("/auth/register/", {
                    username: formData.username,
                    email: formData.email,
                    password: formData.password,
                    role: role.toUpperCase(),
                });

                if (registration.data.verification_required) {
                    setPendingEmail(registration.data.email);
                    setNotice(
                        registration.data.email_sent
                            ? `We emailed a six-digit code to ${registration.data.email}.`
                            : "Account created, but the verification email could not be sent. Use “Resend code” below."
                    );
                    return;
                }

                const loginResponse = await api.post<LoginResponse>("/auth/login/", {
                    username: formData.username,
                    password: formData.password,
                });
                finishLogin(loginResponse.data);
            }
        } catch (err: unknown) {
            console.error(err);
            if (axios.isAxiosError<BackendErrorData>(err) && err.response?.data) {
                const data = err.response.data;

                // Login was refused because the email is not verified yet:
                // move straight to the code panel instead of showing an error.
                if (data.code === "email_not_verified") {
                    setPendingEmail(data.email || formData.email);
                    setGeneralError("");
                    setNotice(
                        `Verify ${data.email || formData.email} to finish signing in. Check your inbox for the six-digit code.`
                    );
                    return;
                }

                if (data.detail) setGeneralError(data.detail);
                else if (data.non_field_errors?.[0]) setGeneralError(data.non_field_errors[0]);
                else {
                    const fieldErrors: { [key: string]: string } = {};
                    if (data.username?.[0]) fieldErrors.username = data.username[0];
                    if (data.email?.[0]) fieldErrors.email = data.email[0];
                    if (data.password?.[0]) fieldErrors.password = data.password[0];
                    if (data.role?.[0]) setGeneralError(data.role[0]);
                    if (Object.keys(fieldErrors).length > 0) {
                        setErrors((prev) => ({ ...prev, ...fieldErrors }));
                    } else if (!data.role?.[0]) {
                        setGeneralError("An error occurred. Please try again.");
                    }
                }
            } else {
                setGeneralError("Network error. Please make sure the backend is running.");
            }
        }
    };

    const handleVerify = async (e: React.FormEvent) => {
        e.preventDefault();
        setGeneralError("");
        setSuccessMessage("");

        if (verificationCode.trim().length !== 6) {
            setGeneralError("Enter the six-digit code from the email.");
            return;
        }

        setVerifying(true);
        try {
            await api.post("/auth/verify-email/", {
                email: pendingEmail,
                code: verificationCode.trim(),
            });

            // Verification succeeded; log in with the credentials just entered.
            const loginResponse = await api.post<LoginResponse>("/auth/login/", {
                username: formData.username,
                password: formData.password,
            });
            setPendingEmail("");
            setVerificationCode("");
            finishLogin(loginResponse.data);
        } catch (err: unknown) {
            if (axios.isAxiosError<BackendErrorData>(err) && err.response?.data) {
                setGeneralError(err.response.data.detail || "Could not verify that code.");
            } else {
                setGeneralError("Network error. Please make sure the backend is running.");
            }
        } finally {
            setVerifying(false);
        }
    };

    const handleResend = async () => {
        setGeneralError("");
        setSuccessMessage("");
        try {
            await api.post("/auth/resend-verification/", { email: pendingEmail });
            setNotice("If that account is still unverified, a new code is on its way.");
        } catch {
            setGeneralError("Could not resend the code. Please try again shortly.");
        }
    };

    const toggleMode = () => {
        setIsLogin(!isLogin);
        setErrors({});
        setGeneralError("");
        setSuccessMessage("");
        setPendingEmail("");
        setVerificationCode("");
        setNotice("");
        setFormData({ username: "", email: "", password: "", confirmPassword: "" });
        setRole("USER");
    };

    return (
        <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.5 }}
            className="max-w-md mx-auto my-10 bg-white p-8 rounded-xl shadow-lg border border-slate-100"
        >
            <h2 className="text-3xl font-bold text-center text-slate-800 mb-8">
                {pendingEmail ? "Verify Your Email" : isLogin ? "Welcome Back" : "Create Account"}
            </h2>

            {generalError && (
                <div className="mb-4 p-3 bg-red-100 text-red-700 rounded-lg text-sm text-center">
                    {generalError}
                </div>
            )}

            {successMessage && (
                <div className="mb-4 p-3 bg-green-100 text-green-700 rounded-lg text-sm text-center">
                    {successMessage}
                </div>
            )}

            {notice && !successMessage && (
                <div className="mb-4 p-3 bg-blue-50 text-blue-800 rounded-lg text-sm text-center">
                    {notice}
                </div>
            )}

            {pendingEmail ? (
                <form onSubmit={handleVerify} className="space-y-4">
                    <p className="text-sm text-slate-600 text-center">
                        Enter the six-digit code sent to <strong>{pendingEmail}</strong>.
                    </p>
                    <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">
                            Verification code
                        </label>
                        <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={6}
                            value={verificationCode}
                            onChange={(e) =>
                                setVerificationCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                            }
                            className="w-full px-4 py-2 border border-slate-300 rounded-lg text-center text-2xl tracking-[0.4em] focus:ring-2 focus:ring-blue-500 outline-none transition"
                            placeholder="000000"
                        />
                    </div>
                    <motion.button
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.98 }}
                        type="submit"
                        disabled={verifying}
                        className="w-full bg-blue-600 text-white px-6 py-3 rounded-lg font-semibold hover:bg-blue-700 transition shadow-md disabled:opacity-60"
                    >
                        {verifying ? "Verifying..." : "Verify and Log In"}
                    </motion.button>
                    <div className="flex items-center justify-between text-sm">
                        <button
                            type="button"
                            onClick={handleResend}
                            className="text-blue-600 font-semibold hover:underline bg-transparent border-none cursor-pointer"
                        >
                            Resend code
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                setPendingEmail("");
                                setVerificationCode("");
                                setNotice("");
                                setGeneralError("");
                            }}
                            className="text-slate-500 hover:underline bg-transparent border-none cursor-pointer"
                        >
                            Back
                        </button>
                    </div>
                </form>
            ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
                {/* Username */}
                <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">Username</label>
                    <input
                        type="text"
                        name="username"
                        value={formData.username}
                        onChange={handleChange}
                        className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition ${
                            errors.username ? "border-red-500" : "border-slate-300"
                        }`}
                        placeholder="Enter your username"
                    />
                    {errors.username && <p className="text-red-500 text-xs mt-1">{errors.username}</p>}
                </div>

                {/* Email & Role - Register Only */}
                {!isLogin && (
                    <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.3 }}
                    >
                        <div className="mb-4">
                            <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
                            <input
                                type="email"
                                name="email"
                                value={formData.email}
                                onChange={handleChange}
                                className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition ${
                                    errors.email ? "border-red-500" : "border-slate-300"
                                }`}
                                placeholder="Enter your email"
                            />
                            {errors.email && <p className="text-red-500 text-xs mt-1">{errors.email}</p>}
                        </div>

                        <div>
                            <label className="block text-sm font-medium text-slate-700 mb-1">Role</label>
                            <select
                                value={role}
                                onChange={(e) => setRole(e.target.value)}
                                className="w-full px-4 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition bg-white"
                            >
                                <option value="USER">Citizen (User)</option>
                                <option value="DONOR">Donor</option>
                                <option value="VOLUNTEER">Volunteer</option>
                            </select>
                        </div>
                    </motion.div>
                )}

                {/* Password */}
                <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">Password</label>
                    <input
                        type="password"
                        name="password"
                        value={formData.password}
                        onChange={handleChange}
                        className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition ${
                            errors.password ? "border-red-500" : "border-slate-300"
                        }`}
                        placeholder="Enter your password"
                    />
                    {errors.password && <p className="text-red-500 text-xs mt-1">{errors.password}</p>}
                </div>

                {/* Confirm Password - Register Only */}
                {!isLogin && (
                    <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.3 }}
                    >
                        <div className="mt-4">
                            <label className="block text-sm font-medium text-slate-700 mb-1">Confirm Password</label>
                            <input
                                type="password"
                                name="confirmPassword"
                                value={formData.confirmPassword}
                                onChange={handleChange}
                                className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 outline-none transition ${
                                    errors.confirmPassword ? "border-red-500" : "border-slate-300"
                                }`}
                                placeholder="Confirm your password"
                            />
                            {errors.confirmPassword && (
                                <p className="text-red-500 text-xs mt-1">{errors.confirmPassword}</p>
                            )}
                        </div>
                    </motion.div>
                )}

                <motion.button
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.98 }}
                    type="submit"
                    className="w-full bg-blue-600 text-white px-6 py-3 rounded-lg font-semibold hover:bg-blue-700 transition shadow-md mt-6"
                >
                    {isLogin ? "Login" : "Register"}
                </motion.button>
            </form>
            )}

            {!pendingEmail && (
            <div className="mt-6 text-center text-sm text-slate-600">
                {isLogin ? "Don't have an account? " : "Already have an account? "}
                <button
                    type="button"
                    onClick={toggleMode}
                    className="text-blue-600 font-semibold hover:underline bg-transparent border-none cursor-pointer"
                >
                    {isLogin ? "Register here" : "Login here"}
                </button>
            </div>
            )}
        </motion.div>
    );
}
