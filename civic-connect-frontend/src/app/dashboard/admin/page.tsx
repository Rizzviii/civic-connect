"use client";

import { useState, useEffect } from "react";
import axios from "axios";
import {
    Card,
    CardContent,
    CardHeader,
    CardTitle,
    Button,
    Input,
    Badge,
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogFooter,
    DialogTrigger,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/components";
import {
    Trash2,
    Search,
    Plus,
    Users,
    CheckCircle,
    TrendingUp,
    AlertCircle,
    Shield,
    Eye,
    MapPin,
    Calendar,
} from "lucide-react";
import api, {
    ComplaintItem,
    ContactMessageItem,
    DonationItem,
    getAuthSession,
    UserItem,
    VolunteerActivityItem,
} from "@/lib/api";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { motion, AnimatePresence } from "framer-motion";

export default function AdminDashboardPage() {
    const { authorized } = useRequireAuth("ADMIN");
    const [activeTab, setActiveTab] = useState("users");
    const [currentUsername, setCurrentUsername] = useState<string | null>(null);

    // Data States
    const [users, setUsers] = useState<UserItem[]>([]);
    const [complaints, setComplaints] = useState<ComplaintItem[]>([]);
    const [donations, setDonations] = useState<DonationItem[]>([]);
    const [activities, setActivities] = useState<VolunteerActivityItem[]>([]);
    const [contactMessages, setContactMessages] = useState<ContactMessageItem[]>([]);

    // Filter States
    const [filterRole, setFilterRole] = useState("all");
    const [search, setSearch] = useState("");

    // Add User Modal States
    const [isAddUserOpen, setIsAddUserOpen] = useState(false);
    const [userName, setUserName] = useState("");
    const [userEmail, setUserEmail] = useState("");
    const [userPassword, setUserPassword] = useState("");
    const [userRole, setUserRole] = useState("USER");

    // Inspect & Delete Complaint State
    const [viewComplaint, setViewComplaint] = useState<ComplaintItem | null>(null);
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);
    const [complaintToDelete, setComplaintToDelete] = useState<ComplaintItem | null>(null);
    const [deleteReason, setDeleteReason] = useState("");

    // Add Volunteer Activity State
    const [isAddActivityOpen, setIsAddActivityOpen] = useState(false);
    const [activityForm, setActivityForm] = useState({
        title: "",
        description: "",
        date: "",
        location: "",
    });

    const loadUsers = async () => {
        const res = await api.get<UserItem[]>("/auth/users/");
        setUsers(res.data);
    };

    useEffect(() => {
        if (!authorized) return;
        let active = true;

        Promise.all([
            api.get<UserItem[]>("/auth/users/"),
            api.get<ComplaintItem[]>("/complaints/"),
            api.get<DonationItem[]>("/donations/"),
            api.get<VolunteerActivityItem[]>("/volunteers/activities/"),
            api.get<ContactMessageItem[]>("/auth/contact/"),
        ])
            .then(([usersRes, complaintsRes, donationsRes, activitiesRes, messagesRes]) => {
                if (!active) return;
                setCurrentUsername(getAuthSession().username);
                setUsers(usersRes.data);
                setComplaints(complaintsRes.data);
                setDonations(donationsRes.data);
                setActivities(activitiesRes.data);
                setContactMessages(messagesRes.data);
            })
            .catch((err) => console.error("Failed to fetch admin dashboard data", err));

        return () => {
            active = false;
        };
    }, [authorized]);

    // User Management Handlers
    const handleAddUser = async () => {
        if (!userName.trim() || !userEmail.trim()) {
            alert("Username and email are required.");
            return;
        }
        try {
            await api.post("/auth/users/", {
                username: userName.trim(),
                email: userEmail.trim(),
                ...(userPassword.trim() ? { password: userPassword.trim() } : {}),
                role: userRole,
            });
            await loadUsers();
            setUserName("");
            setUserEmail("");
            setUserPassword("");
            setUserRole("USER");
            setIsAddUserOpen(false);
        } catch (err: unknown) {
            console.error("Failed to add user", err);
            if (axios.isAxiosError(err) && err.response?.data) {
                alert(`Failed to add user: ${JSON.stringify(err.response.data)}`);
            } else {
                alert("Failed to add user");
            }
        }
    };

    const handleDeleteUser = async (id: number) => {
        if (!confirm("Are you sure you want to delete this user?")) return;
        try {
            await api.delete(`/auth/users/${id}/`);
            setUsers((prev) => prev.filter((u) => u.id !== id));
        } catch (err) {
            console.error("Failed to delete user", err);
            alert("Could not delete user.");
        }
    };

    // Status Updates
    const updateComplaintStatus = async (id: number, newStatus: ComplaintItem["status"]) => {
        try {
            await api.patch(`/complaints/${id}/`, { status: newStatus });
            setComplaints((prev) => prev.map((c) => (c.id === id ? { ...c, status: newStatus } : c)));
        } catch (err) {
            console.error("Failed to update complaint", err);
        }
    };

    const updateDonationStatus = async (id: number, newStatus: DonationItem["status"]) => {
        try {
            await api.patch(`/donations/${id}/`, { status: newStatus });
            setDonations((prev) => prev.map((d) => (d.id === id ? { ...d, status: newStatus } : d)));
        } catch (err) {
            console.error("Failed to update donation", err);
        }
    };

    // Admin Delete Complaint Handler
    const initiateDeleteComplaint = (complaint: ComplaintItem) => {
        setComplaintToDelete(complaint);
        setDeleteReason("Violation of community guidelines.");
        setIsDeleteOpen(true);
    };

    const confirmDeleteComplaint = async () => {
        if (!complaintToDelete || !deleteReason.trim()) return;

        try {
            await api.post(`/complaints/${complaintToDelete.id}/admin_delete/`, {
                reason: deleteReason.trim(),
            });
            setComplaints((prev) => prev.filter((c) => c.id !== complaintToDelete.id));
            setIsDeleteOpen(false);
            setComplaintToDelete(null);
            setDeleteReason("");
        } catch (err) {
            console.error("Failed to delete complaint", err);
            alert("Failed to delete complaint.");
        }
    };

    // Volunteer Activities Handlers
    const handleCreateActivity = async () => {
        if (!activityForm.title.trim() || !activityForm.description.trim() || !activityForm.date) {
            alert("Title, description, and date are required.");
            return;
        }
        try {
            const res = await api.post<VolunteerActivityItem>("/volunteers/activities/", {
                title: activityForm.title.trim(),
                description: activityForm.description.trim(),
                date: new Date(activityForm.date).toISOString(),
                location: activityForm.location.trim(),
            });
            setActivities((prev) => [...prev, res.data]);
            setActivityForm({ title: "", description: "", date: "", location: "" });
            setIsAddActivityOpen(false);
        } catch (err) {
            console.error("Failed to create volunteer activity", err);
            alert("Failed to create volunteer activity.");
        }
    };

    const handleDeleteActivity = async (id: number) => {
        if (!confirm("Delete this volunteer activity?")) return;
        try {
            await api.delete(`/volunteers/activities/${id}/`);
            setActivities((prev) => prev.filter((a) => a.id !== id));
        } catch (err) {
            console.error("Failed to delete activity", err);
        }
    };

    if (!authorized) return null;

    // Filter Users
    const filteredUsers = users.filter(
        (user) =>
            (filterRole === "all" || user.role === filterRole) &&
            user.username.toLowerCase().includes(search.toLowerCase())
    );

    // Derived Stats
    const totalUsers = users.length;
    const activeComplaints = complaints.filter(
        (c) => c.status === "PENDING" || c.status === "IN_PROGRESS"
    ).length;
    const totalDonations = donations
        .filter((d) => d.status === "COMPLETED")
        .reduce((sum, d) => sum + parseFloat(d.amount || "0"), 0);

    const getComplaintBadgeClasses = (status: ComplaintItem["status"]) => {
        switch (status) {
            case "RESOLVED":
                return "bg-green-50 text-green-700 border-green-200";
            case "IN_PROGRESS":
                return "bg-blue-50 text-blue-700 border-blue-200";
            case "REJECTED":
                return "bg-red-50 text-red-700 border-red-200";
            default:
                return "bg-yellow-50 text-yellow-700 border-yellow-200";
        }
    };

    return (
        <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="space-y-8 p-1"
        >
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <div>
                    <h1 className="text-3xl font-bold text-slate-900 tracking-tight">Admin Dashboard</h1>
                    <p className="text-slate-500 mt-1">
                        Manage users, complaints, donations, and volunteer initiatives.
                    </p>
                </div>
                <div className="flex items-center gap-2 bg-white px-3 py-1.5 rounded-full border border-slate-200 shadow-sm text-sm text-slate-600">
                    <Shield className="h-4 w-4 text-blue-600" />
                    <span>Administrator Access</span>
                </div>
            </div>

            {/* Stats Overview */}
            <div className="grid gap-4 md:grid-cols-3">
                <motion.div whileHover={{ y: -4 }} transition={{ type: "spring", stiffness: 300 }}>
                    <Card className="border-l-4 border-l-blue-500 shadow-sm">
                        <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
                            <CardTitle className="text-sm font-medium text-slate-500">Total Users</CardTitle>
                            <Users className="h-4 w-4 text-blue-500" />
                        </CardHeader>
                        <CardContent>
                            <div className="text-2xl font-bold text-slate-900">{totalUsers}</div>
                            <p className="text-xs text-slate-500">Registered on platform</p>
                        </CardContent>
                    </Card>
                </motion.div>
                <motion.div whileHover={{ y: -4 }} transition={{ type: "spring", stiffness: 300 }}>
                    <Card className="border-l-4 border-l-orange-500 shadow-sm">
                        <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
                            <CardTitle className="text-sm font-medium text-slate-500">Active Complaints</CardTitle>
                            <AlertCircle className="h-4 w-4 text-orange-500" />
                        </CardHeader>
                        <CardContent>
                            <div className="text-2xl font-bold text-slate-900">{activeComplaints}</div>
                            <p className="text-xs text-slate-500">Pending or in progress</p>
                        </CardContent>
                    </Card>
                </motion.div>
                <motion.div whileHover={{ y: -4 }} transition={{ type: "spring", stiffness: 300 }}>
                    <Card className="border-l-4 border-l-green-500 shadow-sm">
                        <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
                            <CardTitle className="text-sm font-medium text-slate-500">Verified Funds</CardTitle>
                            <TrendingUp className="h-4 w-4 text-green-500" />
                        </CardHeader>
                        <CardContent>
                            <div className="text-2xl font-bold text-slate-900">₨ {totalDonations.toLocaleString()}</div>
                            <p className="text-xs text-slate-500">Completed contributions</p>
                        </CardContent>
                    </Card>
                </motion.div>
            </div>

            {/* Navigation Tabs */}
            <div className="border-b border-slate-200 overflow-x-auto">
                <nav className="-mb-px flex space-x-8" aria-label="Tabs">
                    {["users", "complaints", "donations", "volunteers", "messages"].map((tab) => (
                        <button
                            type="button"
                            key={tab}
                            onClick={() => setActiveTab(tab)}
                            className={`whitespace-nowrap py-4 px-1 border-b-2 font-medium text-sm transition-colors capitalize ${
                                activeTab === tab
                                    ? "border-blue-500 text-blue-600"
                                    : "border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300"
                            }`}
                        >
                            {tab}
                        </button>
                    ))}
                </nav>
            </div>

            <AnimatePresence mode="wait">
                {/* USERS TAB */}
                {activeTab === "users" && (
                    <motion.div
                        key="users"
                        initial={{ opacity: 0, x: -10 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: 10 }}
                        transition={{ duration: 0.2 }}
                        className="space-y-6"
                    >
                        <div className="flex flex-col sm:flex-row justify-between items-center gap-4 bg-slate-50 p-4 rounded-xl border border-slate-100">
                            <div className="flex gap-3 w-full sm:w-auto items-center">
                                <div className="relative w-full sm:w-64">
                                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                                    <Input
                                        placeholder="Search users..."
                                        value={search}
                                        onChange={(e) => setSearch(e.target.value)}
                                        className="pl-9 bg-white"
                                    />
                                </div>
                                <Select value={filterRole} onValueChange={setFilterRole}>
                                    <SelectTrigger className="w-[180px] bg-white">
                                        <SelectValue placeholder="Role" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="all">All Roles</SelectItem>
                                        <SelectItem value="USER">User</SelectItem>
                                        <SelectItem value="VOLUNTEER">Volunteer</SelectItem>
                                        <SelectItem value="DONOR">Donor</SelectItem>
                                        <SelectItem value="ADMIN">Admin</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>

                            <Dialog open={isAddUserOpen} onOpenChange={setIsAddUserOpen}>
                                <DialogTrigger asChild>
                                    <Button className="bg-slate-900 text-white hover:bg-slate-800 shadow-md transition-all hover:scale-105">
                                        <Plus className="h-4 w-4 mr-2" /> Add New User
                                    </Button>
                                </DialogTrigger>
                                <DialogContent>
                                    <DialogHeader>
                                        <DialogTitle>Add New User</DialogTitle>
                                    </DialogHeader>
                                    <div className="space-y-4 pt-2">
                                        <Input
                                            placeholder="Username"
                                            value={userName}
                                            onChange={(e) => setUserName(e.target.value)}
                                        />
                                        <Input
                                            type="email"
                                            placeholder="Email"
                                            value={userEmail}
                                            onChange={(e) => setUserEmail(e.target.value)}
                                        />
                                        <Input
                                            type="password"
                                            placeholder="Password (min 8 chars, optional)"
                                            value={userPassword}
                                            onChange={(e) => setUserPassword(e.target.value)}
                                        />
                                        <Select value={userRole} onValueChange={setUserRole}>
                                            <SelectTrigger>
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="USER">User</SelectItem>
                                                <SelectItem value="VOLUNTEER">Volunteer</SelectItem>
                                                <SelectItem value="DONOR">Donor</SelectItem>
                                                <SelectItem value="ADMIN">Admin</SelectItem>
                                            </SelectContent>
                                        </Select>
                                        <Button onClick={handleAddUser} className="w-full bg-blue-600 hover:bg-blue-700 text-white">
                                            Create User
                                        </Button>
                                    </div>
                                </DialogContent>
                            </Dialog>
                        </div>

                        <Card className="overflow-hidden shadow-lg border-0 ring-1 ring-slate-200">
                            <CardContent className="p-0 overflow-x-auto">
                                <table className="w-full text-sm text-left">
                                    <thead className="text-xs text-slate-500 uppercase bg-slate-50/50 border-b border-slate-100">
                                        <tr>
                                            <th className="px-6 py-4 font-semibold">User Details</th>
                                            <th className="px-6 py-4 font-semibold">Role</th>
                                            <th className="px-6 py-4 font-semibold text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {filteredUsers.map((user) => (
                                            <tr key={user.id} className="group hover:bg-slate-50/50 transition-colors">
                                                <td className="px-6 py-4">
                                                    <div className="flex items-center gap-3">
                                                        <div className="h-10 w-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 font-bold">
                                                            {user.username.charAt(0).toUpperCase()}
                                                        </div>
                                                        <div>
                                                            <div className="font-medium text-slate-900">{user.username}</div>
                                                            <div className="text-slate-500 text-xs">{user.email}</div>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4">
                                                    <Badge
                                                        className={
                                                            user.role === "ADMIN"
                                                                ? "bg-purple-100 text-purple-700 hover:bg-purple-200"
                                                                : user.role === "DONOR"
                                                                  ? "bg-green-600 text-white hover:bg-green-700"
                                                                  : user.role === "VOLUNTEER"
                                                                    ? "bg-orange-100 text-orange-700 hover:bg-orange-200"
                                                                    : "bg-blue-600 text-white hover:bg-blue-700"
                                                        }
                                                    >
                                                        {user.role}
                                                    </Badge>
                                                </td>
                                                <td className="px-6 py-4 text-right">
                                                    {user.username !== currentUsername ? (
                                                        <Button
                                                            variant="ghost"
                                                            size="sm"
                                                            className="text-slate-400 hover:text-red-600 hover:bg-red-50"
                                                            onClick={() => handleDeleteUser(user.id)}
                                                        >
                                                            <Trash2 className="h-5 w-5" />
                                                        </Button>
                                                    ) : (
                                                        <span className="text-xs text-slate-400">Current user</span>
                                                    )}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </CardContent>
                        </Card>
                    </motion.div>
                )}

                {/* COMPLAINTS TAB */}
                {activeTab === "complaints" && (
                    <motion.div
                        key="complaints"
                        initial={{ opacity: 0, x: -10 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: 10 }}
                        transition={{ duration: 0.2 }}
                        className="space-y-4"
                    >
                        {/* VIEW COMPLAINT DETAIL DIALOG */}
                        <Dialog open={Boolean(viewComplaint)} onOpenChange={(open) => !open && setViewComplaint(null)}>
                            <DialogContent className="sm:max-w-lg">
                                <DialogHeader>
                                    <DialogTitle>{viewComplaint?.title}</DialogTitle>
                                </DialogHeader>
                                {viewComplaint && (
                                    <div className="space-y-4 py-2 text-sm">
                                        {viewComplaint.image && (
                                            <div className="h-48 w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                <img
                                                    src={viewComplaint.image}
                                                    alt={viewComplaint.title}
                                                    className="w-full h-full object-cover"
                                                />
                                            </div>
                                        )}
                                        <div className="flex flex-wrap gap-2">
                                            <Badge variant="secondary">{viewComplaint.category}</Badge>
                                            <span
                                                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${getComplaintBadgeClasses(
                                                    viewComplaint.status
                                                )}`}
                                            >
                                                {viewComplaint.status}
                                            </span>
                                        </div>
                                        <p className="text-slate-700 whitespace-pre-wrap">{viewComplaint.description}</p>
                                        <div className="grid grid-cols-2 gap-2 pt-3 border-t border-slate-100 text-xs text-slate-500">
                                            <span>Reported by: {viewComplaint.created_username}</span>
                                            <span>Location: {viewComplaint.location || "N/A"}</span>
                                            <span>Date: {new Date(viewComplaint.created_at).toLocaleString()}</span>
                                        </div>
                                    </div>
                                )}
                            </DialogContent>
                        </Dialog>

                        {/* DELETE DIALOG */}
                        <Dialog open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
                            <DialogContent>
                                <DialogHeader>
                                    <DialogTitle>Delete Complaint</DialogTitle>
                                </DialogHeader>
                                <div className="space-y-4 py-4">
                                    <p className="text-sm text-slate-600">
                                        Are you sure you want to delete the complaint &ldquo;{complaintToDelete?.title}&rdquo;? This action cannot be undone.
                                    </p>
                                    <div className="space-y-2">
                                        <label className="text-sm font-medium">
                                            Reason for Deletion (Sent via email notification)
                                        </label>
                                        <textarea
                                            className="w-full min-h-[100px] rounded-md border border-slate-200 p-2 text-sm focus:ring-2 focus:ring-red-500 outline-none"
                                            placeholder="e.g. Violation of community guidelines..."
                                            value={deleteReason}
                                            onChange={(e) => setDeleteReason(e.target.value)}
                                        />
                                    </div>
                                    <DialogFooter>
                                        <Button variant="outline" onClick={() => setIsDeleteOpen(false)}>
                                            Cancel
                                        </Button>
                                        <Button className="bg-red-600 hover:bg-red-700 text-white" onClick={confirmDeleteComplaint}>
                                            Delete & Notify
                                        </Button>
                                    </DialogFooter>
                                </div>
                            </DialogContent>
                        </Dialog>

                        <Card className="overflow-hidden shadow-lg border-0 ring-1 ring-slate-200">
                            <CardHeader className="bg-slate-50/50 border-b border-slate-100 py-4">
                                <CardTitle className="text-base text-slate-700">Complaint Management</CardTitle>
                            </CardHeader>
                            <CardContent className="p-0 overflow-x-auto">
                                <table className="w-full text-sm text-left">
                                    <thead className="text-xs text-slate-500 uppercase bg-slate-50">
                                        <tr>
                                            <th className="px-6 py-4 font-semibold">Issue</th>
                                            <th className="px-6 py-4 font-semibold">Category</th>
                                            <th className="px-6 py-4 font-semibold">Reported By</th>
                                            <th className="px-6 py-4 font-semibold">Status</th>
                                            <th className="px-6 py-4 font-semibold text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {complaints.map((c) => (
                                            <tr key={c.id} className="hover:bg-slate-50 transition-colors">
                                                <td className="px-6 py-4 font-medium text-slate-900">{c.title}</td>
                                                <td className="px-6 py-4">
                                                    <span className="inline-flex items-center px-2 py-1 rounded-md bg-slate-100 text-xs font-medium text-slate-600">
                                                        {c.category}
                                                    </span>
                                                </td>
                                                <td className="px-6 py-4 text-slate-600">{c.created_username}</td>
                                                <td className="px-6 py-4">
                                                    <div
                                                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${getComplaintBadgeClasses(
                                                            c.status
                                                        )}`}
                                                    >
                                                        {c.status === "RESOLVED" && <CheckCircle className="h-3 w-3" />}
                                                        {c.status}
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4 text-right">
                                                    <div className="flex justify-end gap-2">
                                                        <Button
                                                            size="sm"
                                                            variant="ghost"
                                                            className="h-8 w-8 p-0 text-slate-500 hover:text-blue-600 hover:bg-blue-50"
                                                            title="View Details"
                                                            onClick={() => setViewComplaint(c)}
                                                        >
                                                            <Eye className="h-4 w-4" />
                                                        </Button>
                                                        <Button
                                                            size="sm"
                                                            variant="ghost"
                                                            className="h-8 w-8 p-0 text-slate-400 hover:text-red-600 hover:bg-red-50"
                                                            title="Delete Complaint"
                                                            onClick={() => initiateDeleteComplaint(c)}
                                                        >
                                                            <Trash2 className="h-4 w-4" />
                                                        </Button>
                                                        {c.status !== "RESOLVED" && c.status !== "REJECTED" && (
                                                            <>
                                                                {c.status !== "IN_PROGRESS" && (
                                                                    <Button
                                                                        size="sm"
                                                                        variant="outline"
                                                                        className="h-8 text-xs"
                                                                        onClick={() => updateComplaintStatus(c.id, "IN_PROGRESS")}
                                                                    >
                                                                        Processing
                                                                    </Button>
                                                                )}
                                                                <Button
                                                                    size="sm"
                                                                    className="h-8 text-xs bg-green-600 hover:bg-green-700 text-white"
                                                                    onClick={() => updateComplaintStatus(c.id, "RESOLVED")}
                                                                >
                                                                    Resolve
                                                                </Button>
                                                                <Button
                                                                    size="sm"
                                                                    variant="outline"
                                                                    className="h-8 text-xs text-red-600 border-red-200 hover:bg-red-50"
                                                                    onClick={() => updateComplaintStatus(c.id, "REJECTED")}
                                                                >
                                                                    Reject
                                                                </Button>
                                                            </>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </CardContent>
                        </Card>
                    </motion.div>
                )}

                {/* DONATIONS TAB */}
                {activeTab === "donations" && (
                    <motion.div
                        key="donations"
                        initial={{ opacity: 0, x: -10 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: 10 }}
                        transition={{ duration: 0.2 }}
                        className="space-y-4"
                    >
                        <Card className="overflow-hidden shadow-lg border-0 ring-1 ring-slate-200">
                            <CardHeader className="bg-slate-50/50 border-b border-slate-100 py-4">
                                <CardTitle className="text-base text-slate-700">Donations Overview</CardTitle>
                            </CardHeader>
                            <CardContent className="p-0 overflow-x-auto">
                                <table className="w-full text-sm text-left">
                                    <thead className="text-xs text-slate-500 uppercase bg-slate-50">
                                        <tr>
                                            <th className="px-6 py-4 font-semibold">Project</th>
                                            <th className="px-6 py-4 font-semibold">Donor</th>
                                            <th className="px-6 py-4 font-semibold">Amount</th>
                                            <th className="px-6 py-4 font-semibold">Status</th>
                                            <th className="px-6 py-4 font-semibold text-right">Verification</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {donations.map((d) => (
                                            <tr key={d.id} className="hover:bg-slate-50 transition-colors">
                                                <td className="px-6 py-4 font-medium text-slate-900">{d.project_name}</td>
                                                <td className="px-6 py-4 text-slate-600">{d.donor_username}</td>
                                                <td className="px-6 py-4 font-mono text-slate-700">₨ {d.amount}</td>
                                                <td className="px-6 py-4">
                                                    <div
                                                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${
                                                            d.status === "COMPLETED"
                                                                ? "bg-green-50 text-green-700 border-green-200"
                                                                : "bg-orange-50 text-orange-700 border-orange-200"
                                                        }`}
                                                    >
                                                        {d.status}
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4 text-right">
                                                    {d.status !== "COMPLETED" && (
                                                        <Button
                                                            size="sm"
                                                            className="h-8 text-xs bg-green-600 hover:bg-green-700 text-white"
                                                            onClick={() => updateDonationStatus(d.id, "COMPLETED")}
                                                        >
                                                            <CheckCircle className="h-3 w-3 mr-1" /> Mark Verified
                                                        </Button>
                                                    )}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </CardContent>
                        </Card>
                    </motion.div>
                )}

                {/* VOLUNTEERS TAB */}
                {activeTab === "volunteers" && (
                    <motion.div
                        key="volunteers"
                        initial={{ opacity: 0, x: -10 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: 10 }}
                        transition={{ duration: 0.2 }}
                        className="space-y-4"
                    >
                        <div className="flex justify-between items-center">
                            <h2 className="text-lg font-semibold text-slate-800">Volunteer Activities</h2>
                            <Dialog open={isAddActivityOpen} onOpenChange={setIsAddActivityOpen}>
                                <DialogTrigger asChild>
                                    <Button className="bg-blue-600 hover:bg-blue-700 text-white">
                                        <Plus className="h-4 w-4 mr-2" /> New Activity
                                    </Button>
                                </DialogTrigger>
                                <DialogContent>
                                    <DialogHeader>
                                        <DialogTitle>Create Volunteer Activity</DialogTitle>
                                    </DialogHeader>
                                    <div className="space-y-4 py-2">
                                        <Input
                                            placeholder="Event Title"
                                            value={activityForm.title}
                                            onChange={(e) => setActivityForm({ ...activityForm, title: e.target.value })}
                                        />
                                        <Input
                                            placeholder="Location (optional)"
                                            value={activityForm.location}
                                            onChange={(e) => setActivityForm({ ...activityForm, location: e.target.value })}
                                        />
                                        <Input
                                            type="datetime-local"
                                            value={activityForm.date}
                                            onChange={(e) => setActivityForm({ ...activityForm, date: e.target.value })}
                                        />
                                        <textarea
                                            className="w-full min-h-[100px] rounded-md border border-slate-200 p-2 text-sm"
                                            placeholder="Description of the activity..."
                                            value={activityForm.description}
                                            onChange={(e) => setActivityForm({ ...activityForm, description: e.target.value })}
                                        />
                                        <Button onClick={handleCreateActivity} className="w-full bg-blue-600 text-white">
                                            Publish Activity
                                        </Button>
                                    </div>
                                </DialogContent>
                            </Dialog>
                        </div>

                        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                            {activities.length === 0 ? (
                                <Card className="col-span-full bg-slate-50 border-dashed">
                                    <CardContent className="py-12 text-center text-slate-500">
                                        No volunteer activities created yet.
                                    </CardContent>
                                </Card>
                            ) : (
                                activities.map((act) => (
                                    <Card key={act.id}>
                                        <CardHeader className="flex flex-row items-start justify-between space-y-0">
                                            <CardTitle className="text-base">{act.title}</CardTitle>
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                className="h-8 w-8 p-0 text-slate-400 hover:text-red-600"
                                                onClick={() => handleDeleteActivity(act.id)}
                                            >
                                                <Trash2 className="h-4 w-4" />
                                            </Button>
                                        </CardHeader>
                                        <CardContent className="space-y-3 text-sm">
                                            <p className="text-slate-600">{act.description}</p>
                                            <div className="flex flex-wrap gap-3 text-xs text-slate-500 pt-2 border-t border-slate-100">
                                                <span className="inline-flex items-center gap-1">
                                                    <Calendar className="h-3.5 w-3.5" />
                                                    {new Date(act.date).toLocaleString()}
                                                </span>
                                                {act.location && (
                                                    <span className="inline-flex items-center gap-1">
                                                        <MapPin className="h-3.5 w-3.5" />
                                                        {act.location}
                                                    </span>
                                                )}
                                                <span className="inline-flex items-center gap-1">
                                                    <Users className="h-3.5 w-3.5" />
                                                    {act.participants_count} joined
                                                </span>
                                            </div>
                                        </CardContent>
                                    </Card>
                                ))
                            )}
                        </div>
                    </motion.div>
                )}

                {/* CONTACT MESSAGES TAB */}
                {activeTab === "messages" && (
                    <motion.div
                        key="messages"
                        initial={{ opacity: 0, x: -10 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: 10 }}
                        transition={{ duration: 0.2 }}
                        className="space-y-4"
                    >
                        <Card className="overflow-hidden shadow-lg border-0 ring-1 ring-slate-200">
                            <CardHeader className="bg-slate-50/50 border-b border-slate-100 py-4">
                                <CardTitle className="text-base text-slate-700">Contact Inquiries</CardTitle>
                            </CardHeader>
                            <CardContent className="p-0 overflow-x-auto">
                                <table className="w-full text-sm text-left">
                                    <thead className="text-xs text-slate-500 uppercase bg-slate-50">
                                        <tr>
                                            <th className="px-6 py-4 font-semibold">Sender</th>
                                            <th className="px-6 py-4 font-semibold">Message</th>
                                            <th className="px-6 py-4 font-semibold text-right">Received</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {contactMessages.length === 0 ? (
                                            <tr>
                                                <td colSpan={3} className="px-6 py-8 text-center text-slate-400">
                                                    No contact messages yet.
                                                </td>
                                            </tr>
                                        ) : (
                                            contactMessages.map((msg) => (
                                                <tr key={msg.id} className="hover:bg-slate-50">
                                                    <td className="px-6 py-4">
                                                        <div className="font-medium text-slate-900">{msg.name}</div>
                                                        <div className="text-xs text-slate-500">{msg.email}</div>
                                                    </td>
                                                    <td className="px-6 py-4 text-slate-700 max-w-md">{msg.message}</td>
                                                    <td className="px-6 py-4 text-right text-slate-500 text-xs">
                                                        {new Date(msg.created_at).toLocaleString()}
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </CardContent>
                        </Card>
                    </motion.div>
                )}
            </AnimatePresence>
        </motion.div>
    );
}
