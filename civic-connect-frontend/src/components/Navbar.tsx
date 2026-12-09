"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Menu, X, LogOut, LayoutDashboard } from "lucide-react";
import { clearAuthSession, getAuthSession, UserRole } from "@/lib/api";

export default function Navbar() {
    const router = useRouter();
    const pathname = usePathname();
    const [mobileOpen, setMobileOpen] = useState(false);
    const [authState, setAuthState] = useState<{ token: string | null; role: UserRole | null; username: string | null }>({
        token: null,
        role: null,
        username: null,
    });

    useEffect(() => {
        const syncAuth = () => {
            setAuthState(getAuthSession());
        };
        syncAuth();
        window.addEventListener("auth-change", syncAuth);
        window.addEventListener("storage", syncAuth);
        return () => {
            window.removeEventListener("auth-change", syncAuth);
            window.removeEventListener("storage", syncAuth);
        };
    }, [pathname]);

    const handleLogout = () => {
        clearAuthSession();
        setMobileOpen(false);
        router.push("/auth");
    };

    const dashboardHref = authState.role ? `/dashboard/${authState.role.toLowerCase()}` : "/auth";

    return (
        <nav className="bg-primary text-primary-foreground shadow-md">
            <div className="container mx-auto px-4 py-4 flex justify-between items-center">
                <Link href="/" className="text-2xl font-bold" onClick={() => setMobileOpen(false)}>
                    CivicConnect
                </Link>

                {/* Desktop Nav */}
                <div className="space-x-6 hidden md:flex items-center">
                    <Link href="/" className="hover:text-blue-100 transition-colors">
                        Home
                    </Link>
                    <Link href="/about" className="hover:text-blue-100 transition-colors">
                        About Us
                    </Link>
                    <Link href="/contact" className="hover:text-blue-100 transition-colors">
                        Contact Us
                    </Link>
                    {authState.token && authState.role ? (
                        <div className="flex items-center gap-3">
                            <Link
                                href={dashboardHref}
                                className="inline-flex items-center gap-1.5 bg-white text-blue-600 px-4 py-2 rounded-full font-semibold hover:bg-blue-50 transition-colors"
                            >
                                <LayoutDashboard className="h-4 w-4" />
                                Dashboard
                            </Link>
                            <button
                                type="button"
                                onClick={handleLogout}
                                className="inline-flex items-center gap-1.5 bg-blue-700/60 hover:bg-blue-700 text-white px-4 py-2 rounded-full font-semibold transition-colors cursor-pointer"
                            >
                                <LogOut className="h-4 w-4" />
                                Logout
                            </button>
                        </div>
                    ) : (
                        <Link
                            href="/auth"
                            className="bg-white text-blue-600 px-4 py-2 rounded-full font-semibold hover:bg-blue-50 transition-colors"
                        >
                            Login / Register
                        </Link>
                    )}
                </div>

                {/* Mobile Hamburger */}
                <button
                    type="button"
                    aria-label="Toggle navigation menu"
                    className="md:hidden p-2 rounded-lg hover:bg-blue-700/50 transition-colors"
                    onClick={() => setMobileOpen((prev) => !prev)}
                >
                    {mobileOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
                </button>
            </div>

            {/* Mobile Dropdown */}
            {mobileOpen && (
                <div className="md:hidden px-4 pb-4 space-y-3 border-t border-blue-500/40 pt-3">
                    <Link href="/" className="block py-1 hover:text-blue-100" onClick={() => setMobileOpen(false)}>
                        Home
                    </Link>
                    <Link href="/about" className="block py-1 hover:text-blue-100" onClick={() => setMobileOpen(false)}>
                        About Us
                    </Link>
                    <Link href="/contact" className="block py-1 hover:text-blue-100" onClick={() => setMobileOpen(false)}>
                        Contact Us
                    </Link>
                    {authState.token && authState.role ? (
                        <div className="flex flex-col gap-2 pt-2">
                            <Link
                                href={dashboardHref}
                                onClick={() => setMobileOpen(false)}
                                className="inline-flex items-center justify-center gap-1.5 bg-white text-blue-600 px-4 py-2 rounded-full font-semibold"
                            >
                                <LayoutDashboard className="h-4 w-4" />
                                Dashboard
                            </Link>
                            <button
                                type="button"
                                onClick={handleLogout}
                                className="inline-flex items-center justify-center gap-1.5 bg-blue-700/70 text-white px-4 py-2 rounded-full font-semibold"
                            >
                                <LogOut className="h-4 w-4" />
                                Logout
                            </button>
                        </div>
                    ) : (
                        <Link
                            href="/auth"
                            onClick={() => setMobileOpen(false)}
                            className="block text-center bg-white text-blue-600 px-4 py-2 rounded-full font-semibold"
                        >
                            Login / Register
                        </Link>
                    )}
                </div>
            )}
        </nav>
    );
}
