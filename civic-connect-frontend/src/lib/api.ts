import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

export type UserRole = 'ADMIN' | 'USER' | 'DONOR' | 'VOLUNTEER';

export interface UserItem {
    id: number;
    username: string;
    email: string;
    role: UserRole;
    phone_number?: string | null;
    address?: string | null;
    date_joined?: string;
}

export interface ComplaintItem {
    id: number;
    title: string;
    description: string;
    category: string;
    status: 'PENDING' | 'IN_PROGRESS' | 'RESOLVED' | 'REJECTED';
    created_by: number;
    created_username: string;
    created_at: string;
    location?: string | null;
    image?: string | null;
}

export interface DonationItem {
    id: number;
    donor: number;
    donor_username: string;
    amount: string;
    project_name: string;
    type: string;
    status: 'PENDING' | 'COMPLETED';
    date: string;
}

export interface VolunteerActivityItem {
    id: number;
    title: string;
    description: string;
    date: string;
    location?: string;
    participants_count: number;
    is_joined: boolean;
}

export interface ContactMessageItem {
    id: number;
    name: string;
    email: string;
    message: string;
    created_at: string;
}

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api';

const api = axios.create({
    baseURL: API_BASE_URL,
    headers: {
        'Content-Type': 'application/json',
    },
});

export function setAuthSession(access: string, refresh: string, role: string, username?: string) {
    if (typeof window === 'undefined') return;
    localStorage.setItem('access_token', access);
    localStorage.setItem('refresh_token', refresh);
    localStorage.setItem('role', role.toUpperCase());
    if (username) {
        localStorage.setItem('username', username);
    }
    window.dispatchEvent(new Event('auth-change'));
}

export function clearAuthSession() {
    if (typeof window === 'undefined') return;
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    localStorage.removeItem('role');
    localStorage.removeItem('username');
    window.dispatchEvent(new Event('auth-change'));
}

export function getAuthSession(): { token: string | null; role: UserRole | null; username: string | null } {
    if (typeof window === 'undefined') {
        return { token: null, role: null, username: null };
    }
    const token = localStorage.getItem('access_token');
    const rawRole = localStorage.getItem('role')?.toUpperCase() || null;
    const validRoles: UserRole[] = ['ADMIN', 'USER', 'DONOR', 'VOLUNTEER'];
    const role = rawRole && validRoles.includes(rawRole as UserRole) ? (rawRole as UserRole) : null;
    const username = localStorage.getItem('username');
    return { token, role, username };
}

// Attach access token to outgoing requests
api.interceptors.request.use(
    (config: InternalAxiosRequestConfig) => {
        if (typeof window !== 'undefined') {
            const token = localStorage.getItem('access_token');
            if (token) {
                config.headers.Authorization = `Bearer ${token}`;
            }
        }
        return config;
    },
    (error) => Promise.reject(error)
);

interface RetryableRequestConfig extends InternalAxiosRequestConfig {
    _retry?: boolean;
}

let isRefreshing = false;
let failedQueue: Array<{ resolve: (token: string) => void; reject: (err: unknown) => void }> = [];

function processQueue(error: unknown, token: string | null) {
    failedQueue.forEach((prom) => {
        if (error) {
            prom.reject(error);
        } else if (token) {
            prom.resolve(token);
        }
    });
    failedQueue = [];
}

// Automatically refresh expired access tokens once before failing
api.interceptors.response.use(
    (response) => response,
    async (error: AxiosError) => {
        const originalRequest = error.config as RetryableRequestConfig | undefined;
        const url = originalRequest?.url || '';
        const isAuthEndpoint =
            url.includes('/auth/login/') ||
            url.includes('/auth/register/') ||
            url.includes('/auth/token/refresh/');

        if (error.response?.status === 401 && originalRequest && !originalRequest._retry && !isAuthEndpoint) {
            if (typeof window === 'undefined') {
                return Promise.reject(error);
            }

            const refreshToken = localStorage.getItem('refresh_token');
            if (!refreshToken) {
                clearAuthSession();
                return Promise.reject(error);
            }

            if (isRefreshing) {
                return new Promise((resolve, reject) => {
                    failedQueue.push({
                        resolve: (newToken: string) => {
                            originalRequest.headers.Authorization = `Bearer ${newToken}`;
                            resolve(api(originalRequest));
                        },
                        reject,
                    });
                });
            }

            originalRequest._retry = true;
            isRefreshing = true;

            try {
                const res = await axios.post<{ access: string; refresh?: string }>(
                    `${API_BASE_URL}/auth/token/refresh/`,
                    { refresh: refreshToken }
                );
                const newAccess = res.data.access;
                localStorage.setItem('access_token', newAccess);
                if (res.data.refresh) {
                    localStorage.setItem('refresh_token', res.data.refresh);
                }
                processQueue(null, newAccess);
                originalRequest.headers.Authorization = `Bearer ${newAccess}`;
                return api(originalRequest);
            } catch (refreshError) {
                processQueue(refreshError, null);
                clearAuthSession();
                window.location.href = '/auth';
                return Promise.reject(refreshError);
            } finally {
                isRefreshing = false;
            }
        }

        return Promise.reject(error);
    }
);

export default api;
