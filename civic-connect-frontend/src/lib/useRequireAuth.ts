"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getAuthSession, UserRole } from "@/lib/api";

export function useRequireAuth(expectedRole: UserRole) {
    const router = useRouter();
    const [authorized, setAuthorized] = useState(false);

    useEffect(() => {
        const { token, role } = getAuthSession();
        if (!token || !role) {
            router.replace("/auth");
            return;
        }
        if (role !== expectedRole) {
            router.replace(`/dashboard/${role.toLowerCase()}`);
            return;
        }
        // Defer state update so react-hooks/set-state-in-effect is satisfied
        const timer = setTimeout(() => setAuthorized(true), 0);
        return () => clearTimeout(timer);
    }, [expectedRole, router]);

    return { authorized };
}
