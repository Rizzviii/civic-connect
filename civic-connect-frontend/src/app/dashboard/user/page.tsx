"use client";

import { useEffect, useRef, useState } from "react";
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
    DialogTrigger,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/components";
import {
    FileText,
    Heart,
    MapPin,
    Plus,
    Trash2,
    CheckCircle,
    Clock,
    Edit,
    Settings,
    Calendar,
    Users,
} from "lucide-react";
import api, { ComplaintItem, UserItem, VolunteerActivityItem } from "@/lib/api";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { motion, AnimatePresence } from "framer-motion";

interface EditComplaintState extends ComplaintItem {
    newImage?: File | null;
}

export default function UserDashboard() {
    const { authorized } = useRequireAuth("USER");
    const [activeTab, setActiveTab] = useState("complaints");
    const [complaints, setComplaints] = useState<ComplaintItem[]>([]);
    const [activities, setActivities] = useState<VolunteerActivityItem[]>([]);
    const [userProfile, setUserProfile] = useState<UserItem | null>(null);

    // Create Complaint State
    const [isCreateOpen, setIsCreateOpen] = useState(false);
    const createFileInputRef = useRef<HTMLInputElement>(null);
    const [newComplaint, setNewComplaint] = useState<{
        title: string;
        description: string;
        category: string;
        location: string;
        image: File | null;
    }>({
        title: "",
        description: "",
        category: "Infrastructure",
        location: "",
        image: null,
    });

    // Edit Complaint State
    const [editComplaint, setEditComplaint] = useState<EditComplaintState | null>(null);
    const [isEditOpen, setIsEditOpen] = useState(false);

    // Edit Profile State
    const [isProfileEditOpen, setIsProfileEditOpen] = useState(false);
    const [profileForm, setProfileForm] = useState({
        email: "",
        phone_number: "",
        address: "",
    });

    const [activityActionId, setActivityActionId] = useState<number | null>(null);

    useEffect(() => {
        if (!authorized) return;
        let active = true;

        Promise.all([
            api.get<UserItem>("/auth/profile/"),
            api.get<ComplaintItem[]>("/complaints/"),
            api.get<VolunteerActivityItem[]>("/volunteers/activities/"),
        ])
            .then(([profileRes, complaintsRes, activitiesRes]) => {
                if (!active) return;
                setUserProfile(profileRes.data);
                setProfileForm({
                    email: profileRes.data.email || "",
                    phone_number: profileRes.data.phone_number || "",
                    address: profileRes.data.address || "",
                });
                setComplaints(complaintsRes.data);
                setActivities(activitiesRes.data);
            })
            .catch((err) => {
                console.error("Failed to load user dashboard data", err);
            });

        return () => {
            active = false;
        };
    }, [authorized]);

    const handleSubmitComplaint = async () => {
        if (!newComplaint.title.trim() || !newComplaint.description.trim()) {
            alert("Please enter both a subject and details.");
            return;
        }

        try {
            const formData = new FormData();
            formData.append("title", newComplaint.title);
            formData.append("description", newComplaint.description);
            formData.append("category", newComplaint.category);
            formData.append("location", newComplaint.location);
            if (newComplaint.image) {
                formData.append("image", newComplaint.image);
            }

            const res = await api.post<ComplaintItem>("/complaints/", formData, {
                headers: { "Content-Type": "multipart/form-data" },
            });

            setComplaints((prev) => [res.data, ...prev]);
            setNewComplaint({
                title: "",
                description: "",
                category: "Infrastructure",
                location: "",
                image: null,
            });
            if (createFileInputRef.current) {
                createFileInputRef.current.value = "";
            }
            setIsCreateOpen(false);
        } catch (err) {
            console.error("Failed to submit complaint", err);
            alert("Failed to submit complaint.");
        }
    };

    const handleDeleteComplaint = async (id: number) => {
        if (!confirm("Are you sure you want to remove this complaint?")) return;
        try {
            await api.delete(`/complaints/${id}/`);
            setComplaints((prev) => prev.filter((c) => c.id !== id));
        } catch (err) {
            console.error("Failed to delete complaint", err);
            alert("Failed to delete complaint.");
        }
    };

    const handleEditClick = (complaint: ComplaintItem) => {
        setEditComplaint({ ...complaint, newImage: null });
        setIsEditOpen(true);
    };

    const handleUpdateComplaint = async () => {
        if (!editComplaint) return;
        if (!editComplaint.title.trim() || !editComplaint.description.trim()) {
            alert("Title and description cannot be empty.");
            return;
        }
        try {
            const formData = new FormData();
            formData.append("title", editComplaint.title);
            formData.append("description", editComplaint.description);
            formData.append("category", editComplaint.category);
            formData.append("location", editComplaint.location || "");

            if (editComplaint.newImage instanceof File) {
                formData.append("image", editComplaint.newImage);
            }

            const res = await api.patch<ComplaintItem>(`/complaints/${editComplaint.id}/`, formData, {
                headers: { "Content-Type": "multipart/form-data" },
            });

            setComplaints((prev) => prev.map((c) => (c.id === editComplaint.id ? res.data : c)));
            setIsEditOpen(false);
            setEditComplaint(null);
        } catch (err) {
            console.error("Failed to update complaint", err);
            alert("Update failed.");
        }
    };

    const handleSaveProfile = async () => {
        try {
            const res = await api.patch<UserItem>("/auth/profile/", profileForm);
            setUserProfile(res.data);
            setIsProfileEditOpen(false);
        } catch (err) {
            console.error("Failed to update profile", err);
            alert("Failed to update profile details.");
        }
    };

    const handleToggleActivity = async (activity: VolunteerActivityItem) => {
        setActivityActionId(activity.id);
        try {
            const endpoint = activity.is_joined
                ? `/volunteers/activities/${activity.id}/leave/`
                : `/volunteers/activities/${activity.id}/join/`;
            const res = await api.post<VolunteerActivityItem>(endpoint);
            setActivities((prev) => prev.map((a) => (a.id === activity.id ? res.data : a)));
        } catch (err) {
            console.error("Failed to update volunteer registration", err);
            alert("Failed to update volunteer status.");
        } finally {
            setActivityActionId(null);
        }
    };

    const getStatusBadgeClasses = (status: ComplaintItem["status"]) => {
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

    if (!authorized) return null;

    const displayName = userProfile?.username || "User";
    const joinedDate = userProfile?.date_joined
        ? new Date(userProfile.date_joined).toLocaleDateString()
        : "N/A";

    return (
        <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="space-y-8 p-1"
        >
            {/* Header Area */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4 border-b border-slate-200 pb-6">
                <div>
                    <h1 className="text-3xl font-bold text-slate-900 tracking-tight">Citizen Portal</h1>
                    <p className="text-slate-500 mt-1">Track your requests and manage your profile.</p>
                </div>
                <div className="flex bg-slate-100 p-1 rounded-lg">
                    <button
                        type="button"
                        onClick={() => setActiveTab("complaints")}
                        className={`px-4 py-2 text-sm font-medium rounded-md transition-all ${
                            activeTab === "complaints"
                                ? "bg-white text-slate-900 shadow-sm"
                                : "text-slate-500 hover:text-slate-700"
                        }`}
                    >
                        Complaints
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab("profile")}
                        className={`px-4 py-2 text-sm font-medium rounded-md transition-all ${
                            activeTab === "profile"
                                ? "bg-white text-slate-900 shadow-sm"
                                : "text-slate-500 hover:text-slate-700"
                        }`}
                    >
                        Profile
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab("volunteer")}
                        className={`px-4 py-2 text-sm font-medium rounded-md transition-all ${
                            activeTab === "volunteer"
                                ? "bg-white text-slate-900 shadow-sm"
                                : "text-slate-500 hover:text-slate-700"
                        }`}
                    >
                        Volunteering
                    </button>
                </div>
            </div>

            {/* Content Area */}
            <div className="min-h-[400px]">
                <AnimatePresence mode="wait">
                    {activeTab === "complaints" && (
                        <motion.div
                            key="complaints"
                            initial={{ opacity: 0, x: -20 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, x: 20 }}
                            transition={{ duration: 0.3 }}
                            className="space-y-6"
                        >
                            <div className="flex justify-between items-center">
                                <h2 className="text-xl font-semibold text-slate-800">My Reports</h2>
                                <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
                                    <DialogTrigger asChild>
                                        <Button className="bg-blue-600 hover:bg-blue-700 text-white shadow-lg hover:shadow-xl hover:-translate-y-0.5 transition-all">
                                            <Plus className="mr-2 h-4 w-4" /> New Complaint
                                        </Button>
                                    </DialogTrigger>
                                    <DialogContent className="sm:max-w-md">
                                        <DialogHeader>
                                            <DialogTitle>File a Complaint</DialogTitle>
                                        </DialogHeader>
                                        <div className="space-y-4 py-2">
                                            <div className="space-y-2">
                                                <label className="text-xs font-semibold uppercase text-slate-500">Subject</label>
                                                <Input
                                                    placeholder="Brief title of the issue"
                                                    value={newComplaint.title}
                                                    onChange={(e) => setNewComplaint({ ...newComplaint, title: e.target.value })}
                                                    className="bg-slate-50 border-slate-200"
                                                />
                                            </div>
                                            <div className="grid grid-cols-2 gap-4">
                                                <div className="space-y-2">
                                                    <label className="text-xs font-semibold uppercase text-slate-500">Category</label>
                                                    <Select
                                                        value={newComplaint.category}
                                                        onValueChange={(val) => setNewComplaint({ ...newComplaint, category: val })}
                                                    >
                                                        <SelectTrigger className="bg-slate-50 border-slate-200">
                                                            <SelectValue />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            <SelectItem value="Infrastructure">Infrastructure</SelectItem>
                                                            <SelectItem value="Sanitation">Sanitation</SelectItem>
                                                            <SelectItem value="Safety">Safety</SelectItem>
                                                            <SelectItem value="Environment">Environment</SelectItem>
                                                            <SelectItem value="Other">Other</SelectItem>
                                                        </SelectContent>
                                                    </Select>
                                                </div>
                                                <div className="space-y-2">
                                                    <label className="text-xs font-semibold uppercase text-slate-500">Location</label>
                                                    <Input
                                                        placeholder="Where is this?"
                                                        value={newComplaint.location}
                                                        onChange={(e) => setNewComplaint({ ...newComplaint, location: e.target.value })}
                                                        className="bg-slate-50 border-slate-200"
                                                    />
                                                </div>
                                            </div>
                                            <div className="space-y-2">
                                                <label className="text-xs font-semibold uppercase text-slate-500">Photo (Optional)</label>
                                                <Input
                                                    ref={createFileInputRef}
                                                    type="file"
                                                    accept="image/*"
                                                    onChange={(e) =>
                                                        setNewComplaint({
                                                            ...newComplaint,
                                                            image: e.target.files ? e.target.files[0] : null,
                                                        })
                                                    }
                                                    className="bg-slate-50 border-slate-200 cursor-pointer"
                                                />
                                            </div>
                                            <div className="space-y-2">
                                                <label className="text-xs font-semibold uppercase text-slate-500">Details</label>
                                                <textarea
                                                    className="w-full min-h-[100px] rounded-lg border border-slate-200 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                                                    placeholder="Please provide specific details..."
                                                    value={newComplaint.description}
                                                    onChange={(e) => setNewComplaint({ ...newComplaint, description: e.target.value })}
                                                />
                                            </div>
                                            <Button onClick={handleSubmitComplaint} className="w-full bg-blue-600 text-white font-semibold h-11">
                                                Submit Report
                                            </Button>
                                        </div>
                                    </DialogContent>
                                </Dialog>
                            </div>

                            {/* Edit Complaint Dialog */}
                            <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
                                <DialogContent className="sm:max-w-md">
                                    <DialogHeader>
                                        <DialogTitle>Edit Complaint</DialogTitle>
                                    </DialogHeader>
                                    {editComplaint && (
                                        <div className="space-y-4 py-2">
                                            <div className="space-y-2">
                                                <label className="text-xs font-medium text-slate-500">Subject</label>
                                                <Input
                                                    value={editComplaint.title}
                                                    onChange={(e) =>
                                                        setEditComplaint({ ...editComplaint, title: e.target.value })
                                                    }
                                                />
                                            </div>
                                            <div className="grid grid-cols-2 gap-4">
                                                <div className="space-y-2">
                                                    <label className="text-xs font-medium text-slate-500">Category</label>
                                                    <Select
                                                        value={editComplaint.category}
                                                        onValueChange={(val) =>
                                                            setEditComplaint({ ...editComplaint, category: val })
                                                        }
                                                    >
                                                        <SelectTrigger>
                                                            <SelectValue />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            <SelectItem value="Infrastructure">Infrastructure</SelectItem>
                                                            <SelectItem value="Sanitation">Sanitation</SelectItem>
                                                            <SelectItem value="Safety">Safety</SelectItem>
                                                            <SelectItem value="Environment">Environment</SelectItem>
                                                            <SelectItem value="Other">Other</SelectItem>
                                                        </SelectContent>
                                                    </Select>
                                                </div>
                                                <div className="space-y-2">
                                                    <label className="text-xs font-medium text-slate-500">Location</label>
                                                    <Input
                                                        value={editComplaint.location || ""}
                                                        onChange={(e) =>
                                                            setEditComplaint({ ...editComplaint, location: e.target.value })
                                                        }
                                                    />
                                                </div>
                                            </div>
                                            <div className="space-y-2">
                                                <label className="text-xs font-medium text-slate-500">Description</label>
                                                <textarea
                                                    className="w-full min-h-[100px] rounded-md border border-slate-200 p-2 text-sm"
                                                    value={editComplaint.description}
                                                    onChange={(e) =>
                                                        setEditComplaint({ ...editComplaint, description: e.target.value })
                                                    }
                                                />
                                            </div>
                                            <div className="space-y-2">
                                                <label className="text-xs font-medium text-slate-500">Update Photo (Optional)</label>
                                                <Input
                                                    type="file"
                                                    accept="image/*"
                                                    onChange={(e) =>
                                                        setEditComplaint({
                                                            ...editComplaint,
                                                            newImage: e.target.files ? e.target.files[0] : null,
                                                        })
                                                    }
                                                />
                                            </div>
                                            <Button onClick={handleUpdateComplaint} className="w-full bg-blue-600 text-white mt-2">
                                                Save Changes
                                            </Button>
                                        </div>
                                    )}
                                </DialogContent>
                            </Dialog>

                            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                                {complaints.length === 0 ? (
                                    <div className="col-span-full flex flex-col items-center justify-center py-20 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                                        <div className="h-12 w-12 bg-slate-100 rounded-full flex items-center justify-center mb-4">
                                            <FileText className="h-6 w-6 text-slate-400" />
                                        </div>
                                        <p className="text-slate-500 font-medium">No complaints filed.</p>
                                        <p className="text-slate-400 text-sm">See something wrong? File a report.</p>
                                    </div>
                                ) : (
                                    complaints.map((complaint, index) => (
                                        <motion.div
                                            initial={{ opacity: 0, y: 20 }}
                                            animate={{ opacity: 1, y: 0 }}
                                            transition={{ delay: index * 0.05 }}
                                            key={complaint.id}
                                        >
                                            <Card className="hover:shadow-lg transition-all border-slate-200 group overflow-hidden h-full flex flex-col">
                                                {complaint.image && (
                                                    <div className="h-40 w-full overflow-hidden bg-slate-100 relative border-b border-slate-100">
                                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                                        <img
                                                            src={complaint.image}
                                                            alt={complaint.title}
                                                            className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                                                        />
                                                    </div>
                                                )}

                                                <CardHeader className="pb-2 pt-4 px-4 relative">
                                                    <div className="flex justify-between items-start gap-2">
                                                        <div className="space-y-1">
                                                            <div className="text-xs font-bold text-blue-600 uppercase tracking-wider">
                                                                {complaint.category}
                                                            </div>
                                                            <CardTitle className="text-lg font-bold text-slate-900 group-hover:text-blue-700 transition-colors line-clamp-1">
                                                                {complaint.title}
                                                            </CardTitle>
                                                        </div>
                                                        <div
                                                            className={`px-2.5 py-0.5 rounded-full text-xs font-bold border whitespace-nowrap ${getStatusBadgeClasses(
                                                                complaint.status
                                                            )}`}
                                                        >
                                                            {complaint.status}
                                                        </div>
                                                    </div>
                                                </CardHeader>
                                                <CardContent className="px-4 pb-4 flex flex-col flex-grow">
                                                    <p className="text-slate-600 text-sm mb-4 line-clamp-3 flex-grow">
                                                        {complaint.description}
                                                    </p>
                                                    <div className="pt-3 border-t border-slate-100 mt-2">
                                                        <div className="flex items-center justify-between text-xs text-slate-500 mb-3">
                                                            <div className="flex items-center gap-1.5">
                                                                <MapPin className="h-3.5 w-3.5" />
                                                                <span className="truncate max-w-[120px]">{complaint.location || "N/A"}</span>
                                                            </div>
                                                            <div className="flex items-center gap-1.5">
                                                                <Clock className="h-3.5 w-3.5" />
                                                                <span>{new Date(complaint.created_at).toLocaleDateString()}</span>
                                                            </div>
                                                        </div>

                                                        {complaint.status === "PENDING" && (
                                                            <div className="flex gap-2 justify-end">
                                                                <Button
                                                                    size="sm"
                                                                    variant="outline"
                                                                    className="h-8 px-2 text-slate-600 hover:text-blue-600 hover:bg-blue-50 border-slate-200"
                                                                    onClick={() => handleEditClick(complaint)}
                                                                >
                                                                    <Edit className="h-3.5 w-3.5 mr-1" /> Edit
                                                                </Button>
                                                                <Button
                                                                    size="sm"
                                                                    variant="outline"
                                                                    className="h-8 px-2 text-slate-600 hover:text-red-600 hover:bg-red-50 border-slate-200"
                                                                    onClick={() => handleDeleteComplaint(complaint.id)}
                                                                >
                                                                    <Trash2 className="h-3.5 w-3.5 mr-1" /> Delete
                                                                </Button>
                                                            </div>
                                                        )}
                                                    </div>
                                                </CardContent>
                                            </Card>
                                        </motion.div>
                                    ))
                                )}
                            </div>
                        </motion.div>
                    )}

                    {activeTab === "profile" && (
                        <motion.div
                            key="profile"
                            initial={{ opacity: 0, x: 20 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, x: -20 }}
                            transition={{ duration: 0.3 }}
                        >
                            <Dialog open={isProfileEditOpen} onOpenChange={setIsProfileEditOpen}>
                                <DialogContent>
                                    <DialogHeader>
                                        <DialogTitle>Edit Profile Details</DialogTitle>
                                    </DialogHeader>
                                    <div className="space-y-4 py-2">
                                        <div className="space-y-1">
                                            <label className="text-xs font-medium text-slate-500">Email</label>
                                            <Input
                                                type="email"
                                                value={profileForm.email}
                                                onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <label className="text-xs font-medium text-slate-500">Phone Number</label>
                                            <Input
                                                value={profileForm.phone_number}
                                                onChange={(e) => setProfileForm({ ...profileForm, phone_number: e.target.value })}
                                                placeholder="e.g. +92 300 1234567"
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <label className="text-xs font-medium text-slate-500">Address</label>
                                            <textarea
                                                className="w-full min-h-[80px] rounded-md border border-slate-200 p-2 text-sm"
                                                value={profileForm.address}
                                                onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })}
                                                placeholder="Enter your address"
                                            />
                                        </div>
                                        <Button onClick={handleSaveProfile} className="w-full bg-blue-600 text-white">
                                            Save Profile
                                        </Button>
                                    </div>
                                </DialogContent>
                            </Dialog>

                            <Card className="max-w-3xl mx-auto overflow-hidden shadow-xl border-slate-200">
                                <div className="h-32 bg-gradient-to-r from-blue-600 to-indigo-600 relative">
                                    <div className="absolute -bottom-10 left-8 p-1 bg-white rounded-full">
                                        <div className="h-20 w-20 bg-slate-100 rounded-full flex items-center justify-center text-slate-500 text-2xl font-bold shadow-inner">
                                            {displayName.charAt(0).toUpperCase()}
                                        </div>
                                    </div>
                                </div>
                                <div className="pt-12 pb-8 px-8">
                                    <div className="flex justify-between items-start mb-6">
                                        <div>
                                            <h2 className="text-2xl font-bold text-slate-900">{displayName}</h2>
                                            <div className="text-slate-500 flex items-center gap-2">
                                                <Badge variant="secondary" className="mt-1">
                                                    {userProfile?.role || "USER"}
                                                </Badge>
                                            </div>
                                        </div>
                                        <Button variant="outline" size="sm" onClick={() => setIsProfileEditOpen(true)}>
                                            <Settings className="h-4 w-4 mr-2" /> Edit Details
                                        </Button>
                                    </div>

                                    <div className="grid md:grid-cols-2 gap-6 pt-6 border-t border-slate-100">
                                        <div className="space-y-1">
                                            <p className="text-xs font-semibold uppercase text-slate-400">Contact Email</p>
                                            <p className="font-medium text-slate-800">{userProfile?.email || "Not provided"}</p>
                                        </div>
                                        <div className="space-y-1">
                                            <p className="text-xs font-semibold uppercase text-slate-400">Member Since</p>
                                            <p className="font-medium text-slate-800">{joinedDate}</p>
                                        </div>
                                        <div className="space-y-1">
                                            <p className="text-xs font-semibold uppercase text-slate-400">Phone Number</p>
                                            <p className="font-medium text-slate-800">{userProfile?.phone_number || "Not set"}</p>
                                        </div>
                                        <div className="space-y-1">
                                            <p className="text-xs font-semibold uppercase text-slate-400">Address</p>
                                            <p className="font-medium text-slate-800">{userProfile?.address || "Not set"}</p>
                                        </div>
                                        <div className="space-y-1">
                                            <p className="text-xs font-semibold uppercase text-slate-400">Account Status</p>
                                            <div className="flex items-center gap-2 text-green-600 font-medium text-sm">
                                                <CheckCircle className="h-4 w-4" /> Active Citizen Account
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </Card>
                        </motion.div>
                    )}

                    {activeTab === "volunteer" && (
                        <motion.div
                            key="volunteer"
                            initial={{ opacity: 0, scale: 0.98 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.98 }}
                            transition={{ duration: 0.3 }}
                            className="space-y-6"
                        >
                            <div className="flex justify-between items-center">
                                <h2 className="text-xl font-semibold text-slate-800">Community Events</h2>
                                <Badge variant="secondary">
                                    {activities.filter((a) => a.is_joined).length} Joined
                                </Badge>
                            </div>

                            {activities.length === 0 ? (
                                <div className="flex flex-col items-center justify-center min-h-[320px] border-2 border-dashed border-slate-200 rounded-2xl bg-slate-50 p-6">
                                    <div className="h-16 w-16 bg-white rounded-full flex items-center justify-center shadow-sm mb-4">
                                        <Heart className="h-8 w-8 text-red-400" />
                                    </div>
                                    <h3 className="text-xl font-bold text-slate-800">No Community Events Yet</h3>
                                    <p className="text-slate-500 mt-2 max-w-md text-center text-sm">
                                        We&apos;re working on gathering volunteer opportunities in your area. Check back soon to see how you can help!
                                    </p>
                                </div>
                            ) : (
                                <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                                    {activities.map((activity) => (
                                        <Card key={activity.id} className="flex flex-col justify-between">
                                            <CardHeader>
                                                <div className="flex items-start justify-between gap-2">
                                                    <CardTitle className="text-lg text-slate-900">{activity.title}</CardTitle>
                                                    {activity.is_joined && (
                                                        <Badge className="bg-green-100 text-green-700 hover:bg-green-100">
                                                            Joined
                                                        </Badge>
                                                    )}
                                                </div>
                                            </CardHeader>
                                            <CardContent className="space-y-4">
                                                <p className="text-sm text-slate-600">{activity.description}</p>
                                                <div className="flex flex-wrap gap-3 text-xs text-slate-500 pt-2 border-t border-slate-100">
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
                                                    disabled={activityActionId === activity.id}
                                                    onClick={() => handleToggleActivity(activity)}
                                                >
                                                    {activityActionId === activity.id
                                                        ? "Updating..."
                                                        : activity.is_joined
                                                          ? "Leave Event"
                                                          : "Volunteer Now"}
                                                </Button>
                                            </CardContent>
                                        </Card>
                                    ))}
                                </div>
                            )}
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        </motion.div>
    );
}
