"use client";

import { useEffect, useState } from "react";
import {
    Card,
    CardContent,
    CardHeader,
    CardTitle,
    Button,
    Badge,
} from "@/components/ui/components";
import { Calendar, CheckCircle2, HeartHandshake, MapPin, Users } from "lucide-react";
import api, { VolunteerActivityItem } from "@/lib/api";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { motion } from "framer-motion";

export default function VolunteerDashboard() {
    const { authorized } = useRequireAuth("VOLUNTEER");
    const [activities, setActivities] = useState<VolunteerActivityItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [actionId, setActionId] = useState<number | null>(null);

    useEffect(() => {
        if (!authorized) return;
        let active = true;
        api.get<VolunteerActivityItem[]>("/volunteers/activities/")
            .then((res) => {
                if (active) setActivities(res.data);
            })
            .catch((err) => console.error("Failed to fetch activities", err))
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [authorized]);

    const handleToggleJoin = async (activity: VolunteerActivityItem) => {
        setActionId(activity.id);
        try {
            const endpoint = activity.is_joined
                ? `/volunteers/activities/${activity.id}/leave/`
                : `/volunteers/activities/${activity.id}/join/`;
            const res = await api.post<VolunteerActivityItem>(endpoint);
            setActivities((prev) => prev.map((a) => (a.id === activity.id ? res.data : a)));
        } catch (err) {
            console.error("Failed to update participation", err);
            alert("Failed to update participation. Please try again.");
        } finally {
            setActionId(null);
        }
    };

    if (!authorized) return null;

    const joinedCount = activities.filter((a) => a.is_joined).length;
    const totalParticipants = activities.reduce((sum, a) => sum + a.participants_count, 0);

    return (
        <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="space-y-8 p-1"
        >
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <div>
                    <h1 className="text-3xl font-bold text-slate-900 tracking-tight">Volunteer Dashboard</h1>
                    <p className="text-slate-500 mt-1">
                        Browse community drives and manage your upcoming volunteer commitments.
                    </p>
                </div>
                <Badge className="bg-orange-100 text-orange-700 hover:bg-orange-100 px-3 py-1">
                    Active Volunteer
                </Badge>
            </div>

            {/* Stats */}
            <div className="grid gap-4 md:grid-cols-3">
                <Card className="border-l-4 border-l-blue-500 shadow-sm">
                    <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
                        <CardTitle className="text-sm font-medium text-slate-500">Available Events</CardTitle>
                        <Calendar className="h-4 w-4 text-blue-500" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold text-slate-900">{activities.length}</div>
                        <p className="text-xs text-slate-500">Community initiatives</p>
                    </CardContent>
                </Card>

                <Card className="border-l-4 border-l-green-500 shadow-sm">
                    <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
                        <CardTitle className="text-sm font-medium text-slate-500">My Commitments</CardTitle>
                        <CheckCircle2 className="h-4 w-4 text-green-500" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold text-slate-900">{joinedCount}</div>
                        <p className="text-xs text-slate-500">Activities you joined</p>
                    </CardContent>
                </Card>

                <Card className="border-l-4 border-l-orange-500 shadow-sm">
                    <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
                        <CardTitle className="text-sm font-medium text-slate-500">Total Sign-ups</CardTitle>
                        <Users className="h-4 w-4 text-orange-500" />
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold text-slate-900">{totalParticipants}</div>
                        <p className="text-xs text-slate-500">Across all events</p>
                    </CardContent>
                </Card>
            </div>

            {/* Activities List */}
            {loading ? (
                <div className="py-12 text-center text-slate-500">Loading volunteer opportunities...</div>
            ) : activities.length === 0 ? (
                <Card className="bg-slate-50 border-dashed">
                    <CardContent className="flex flex-col items-center justify-center py-16 text-center">
                        <HeartHandshake className="h-12 w-12 text-slate-300 mb-3" />
                        <h3 className="text-lg font-semibold text-slate-800">No volunteer events yet</h3>
                        <p className="text-sm text-slate-500 mt-1 max-w-md">
                            Administrators haven&apos;t posted any volunteer activities yet. Check back soon!
                        </p>
                    </CardContent>
                </Card>
            ) : (
                <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                    {activities.map((activity) => (
                        <Card key={activity.id} className="flex flex-col justify-between hover:shadow-lg transition-shadow">
                            <CardHeader>
                                <div className="flex items-start justify-between gap-2">
                                    <CardTitle className="text-lg text-slate-900">{activity.title}</CardTitle>
                                    {activity.is_joined && (
                                        <Badge className="bg-green-100 text-green-700 hover:bg-green-100 shrink-0">
                                            Joined
                                        </Badge>
                                    )}
                                </div>
                            </CardHeader>
                            <CardContent className="space-y-4 flex-grow flex flex-col justify-between">
                                <p className="text-sm text-slate-600">{activity.description}</p>
                                <div className="space-y-3 pt-3 border-t border-slate-100">
                                    <div className="flex flex-wrap gap-3 text-xs text-slate-500">
                                        <span className="inline-flex items-center gap-1">
                                            <Calendar className="h-3.5 w-3.5" />
                                            {new Date(activity.date).toLocaleString()}
                                        </span>
                                        {activity.location && (
                                            <span className="inline-flex items-center gap-1">
                                                <MapPin className="h-3.5 w-3.5" />
                                                {activity.location}
                                            </span>
                                        )}
                                        <span className="inline-flex items-center gap-1">
                                            <Users className="h-3.5 w-3.5" />
                                            {activity.participants_count} joined
                                        </span>
                                    </div>
                                    <Button
                                        variant={activity.is_joined ? "outline" : "default"}
                                        className="w-full"
                                        disabled={actionId === activity.id}
                                        onClick={() => handleToggleJoin(activity)}
                                    >
                                        {actionId === activity.id
                                            ? "Updating..."
                                            : activity.is_joined
                                              ? "Leave Event"
                                              : "Join Event"}
                                    </Button>
                                </div>
                            </CardContent>
                        </Card>
                    ))}
                </div>
            )}
        </motion.div>
    );
}
