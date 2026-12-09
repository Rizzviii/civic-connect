"use client";

import { useState, useEffect } from "react";
import {
    Card,
    CardHeader,
    CardTitle,
    CardContent,
    Button,
    Input,
    Badge,
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
    Select,
    SelectTrigger,
    SelectValue,
    SelectContent,
    SelectItem,
} from "@/components/ui/components";
import {
    HandCoins,
    PlusCircle,
    Clock,
    CheckCircle2,
    Heart,
    GraduationCap,
    Stethoscope,
    ShieldAlert,
    Users,
} from "lucide-react";
import api, { DonationItem } from "@/lib/api";
import { useRequireAuth } from "@/lib/useRequireAuth";
import { motion } from "framer-motion";

export default function DonorDashboard() {
    const { authorized } = useRequireAuth("DONOR");
    const [donations, setDonations] = useState<DonationItem[]>([]);
    const [myDonations, setMyDonations] = useState<DonationItem[]>([]);
    const [isDonateOpen, setIsDonateOpen] = useState(false);

    const [form, setForm] = useState({
        project: "",
        type: "",
        amount: "",
    });

    const loadDonations = async () => {
        const res = await api.get<DonationItem[]>("/donations/");
        const allDonations = res.data;
        setDonations(allDonations.filter((d) => d.status === "COMPLETED"));
        setMyDonations(allDonations.filter((d) => d.status === "PENDING"));
    };

    useEffect(() => {
        if (!authorized) return;
        let active = true;
        api.get<DonationItem[]>("/donations/")
            .then((res) => {
                if (!active) return;
                setDonations(res.data.filter((d) => d.status === "COMPLETED"));
                setMyDonations(res.data.filter((d) => d.status === "PENDING"));
            })
            .catch((err) => console.error("Failed to fetch donations", err));
        return () => {
            active = false;
        };
    }, [authorized]);

    const handleSubmit = async () => {
        if (!form.project.trim() || !form.type || !form.amount) {
            alert("Please fill all fields.");
            return;
        }
        const numericAmount = parseFloat(form.amount);
        if (Number.isNaN(numericAmount) || numericAmount <= 0) {
            alert("Please enter a valid donation amount greater than zero.");
            return;
        }

        try {
            await api.post("/donations/", {
                project_name: form.project.trim(),
                type: form.type,
                amount: numericAmount.toFixed(2),
            });
            await loadDonations();
            setForm({ project: "", type: "", amount: "" });
            setIsDonateOpen(false);
        } catch (err) {
            console.error("Failed to add donation", err);
            alert("Failed to add donation. Please check your input and try again.");
        }
    };

    const handleDownloadReceipt = (donation: DonationItem) => {
        const receiptText = [
            "=========================================",
            "       CIVICCONNECT DONATION RECEIPT     ",
            "=========================================",
            `Receipt ID   : #CC-${donation.id}`,
            `Donor        : ${donation.donor_username}`,
            `Project      : ${donation.project_name}`,
            `Cause Type   : ${donation.type}`,
            `Amount       : PKR ${donation.amount}`,
            `Status       : ${donation.status}`,
            `Date         : ${new Date(donation.date).toLocaleString()}`,
            "=========================================",
            "Thank you for supporting CivicConnect!",
        ].join("\n");

        const blob = new Blob([receiptText], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `civicconnect-receipt-${donation.id}.txt`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    };

    if (!authorized) return null;

    const totalDonated = donations.reduce((sum, d) => sum + parseFloat(d.amount || "0"), 0);
    const causesSupported = new Set(donations.map((d) => d.type)).size;
    const impactPercentage = Math.min(100, Math.round((causesSupported / 4) * 100));

    const getIconForType = (type: string) => {
        switch (type) {
            case "Education":
                return <GraduationCap className="h-5 w-5 text-blue-500" />;
            case "Health":
                return <Stethoscope className="h-5 w-5 text-red-500" />;
            case "Emergency":
                return <ShieldAlert className="h-5 w-5 text-orange-500" />;
            case "Welfare":
                return <Users className="h-5 w-5 text-green-500" />;
            default:
                return <Heart className="h-5 w-5 text-pink-500" />;
        }
    };

    return (
        <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="space-y-8 p-1"
        >
            {/* Header */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <div>
                    <h1 className="text-3xl font-bold text-slate-900 tracking-tight">Donor Dashboard</h1>
                    <p className="text-slate-500 mt-1">Your generosity is changing lives.</p>
                </div>

                <Dialog open={isDonateOpen} onOpenChange={setIsDonateOpen}>
                    <DialogTrigger asChild>
                        <Button className="bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-700 hover:to-emerald-700 text-white shadow-lg hover:shadow-xl hover:-translate-y-0.5 transition-all rounded-full px-6">
                            <PlusCircle className="h-4 w-4 mr-2" />
                            Make a Donation
                        </Button>
                    </DialogTrigger>

                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>Make a Difference</DialogTitle>
                        </DialogHeader>
                        <div className="space-y-4 mt-4">
                            <div className="space-y-2">
                                <label className="text-xs font-semibold uppercase text-slate-500">Project Name</label>
                                <Input
                                    placeholder="e.g. City School Fund"
                                    value={form.project}
                                    onChange={(e) => setForm({ ...form, project: e.target.value })}
                                />
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-semibold uppercase text-slate-500">Cause Type</label>
                                <Select
                                    value={form.type}
                                    onValueChange={(value) => setForm({ ...form, type: value })}
                                >
                                    <SelectTrigger>
                                        <SelectValue placeholder="Select Cause" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="Education">Education</SelectItem>
                                        <SelectItem value="Health">Health</SelectItem>
                                        <SelectItem value="Emergency">Emergency</SelectItem>
                                        <SelectItem value="Welfare">Welfare</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-semibold uppercase text-slate-500">Amount (₨)</label>
                                <Input
                                    type="number"
                                    min="1"
                                    step="0.01"
                                    placeholder="0.00"
                                    value={form.amount}
                                    onChange={(e) => setForm({ ...form, amount: e.target.value })}
                                    className="text-lg font-medium"
                                />
                            </div>

                            <Button onClick={handleSubmit} className="w-full bg-green-600 hover:bg-green-700 text-white h-11 text-base">
                                Confirm Donation
                            </Button>
                        </div>
                    </DialogContent>
                </Dialog>
            </div>

            {/* Impact Stats */}
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                <motion.div whileHover={{ scale: 1.02 }} transition={{ type: "spring", stiffness: 300 }}>
                    <Card className="bg-gradient-to-br from-green-500 to-emerald-600 border-none text-white shadow-lg relative overflow-hidden">
                        <div className="absolute top-0 right-0 p-4 opacity-20">
                            <HandCoins className="h-24 w-24" />
                        </div>
                        <CardHeader className="pb-2 relative z-10">
                            <CardTitle className="text-green-100 font-medium text-sm uppercase tracking-wider">
                                Total Contribution
                            </CardTitle>
                        </CardHeader>
                        <CardContent className="relative z-10">
                            <div className="text-4xl font-bold">₨ {totalDonated.toLocaleString()}</div>
                            <p className="text-green-100/80 text-sm mt-1">Thank you for your support!</p>
                        </CardContent>
                    </Card>
                </motion.div>

                <motion.div whileHover={{ scale: 1.02 }} transition={{ type: "spring", stiffness: 300 }}>
                    <Card className="border-l-4 border-l-blue-500 shadow-sm">
                        <CardHeader className="flex flex-row items-center justify-between pb-2">
                            <CardTitle className="text-sm font-medium text-slate-500 uppercase tracking-wider">
                                Causes Supported
                            </CardTitle>
                            <Heart className="h-4 w-4 text-pink-500" />
                        </CardHeader>
                        <CardContent>
                            <div className="text-3xl font-bold text-slate-900">{causesSupported}</div>
                            <p className="text-slate-500 text-sm">Unique initiatives impacted</p>
                        </CardContent>
                    </Card>
                </motion.div>

                <motion.div whileHover={{ scale: 1.02 }} transition={{ type: "spring", stiffness: 300 }}>
                    <Card className="border-l-4 border-l-yellow-500 shadow-sm">
                        <CardHeader className="flex flex-row items-center justify-between pb-2">
                            <CardTitle className="text-sm font-medium text-slate-500 uppercase tracking-wider">
                                Pending
                            </CardTitle>
                            <Clock className="h-4 w-4 text-yellow-500" />
                        </CardHeader>
                        <CardContent>
                            <div className="text-3xl font-bold text-slate-900">{myDonations.length}</div>
                            <p className="text-slate-500 text-sm">Awaiting verification</p>
                        </CardContent>
                    </Card>
                </motion.div>
            </div>

            <div className="grid gap-8 lg:grid-cols-3">
                {/* Recent / Pending Donations (Left Column) */}
                <div className="lg:col-span-2 space-y-6">
                    <motion.div
                        initial={{ opacity: 0, x: -20 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ duration: 0.3, delay: 0.1 }}
                    >
                        <div className="flex items-center gap-2 mb-4">
                            <Clock className="h-5 w-5 text-slate-400" />
                            <h2 className="text-lg font-semibold text-slate-800">Pending Validations</h2>
                        </div>

                        {myDonations.length === 0 ? (
                            <Card className="bg-slate-50 border-dashed">
                                <CardContent className="flex flex-col items-center justify-center py-10 text-slate-500">
                                    <CheckCircle2 className="h-10 w-10 mb-2 text-slate-300" />
                                    <p>All contributions processed.</p>
                                </CardContent>
                            </Card>
                        ) : (
                            <div className="space-y-3">
                                {myDonations.map((d) => (
                                    <motion.div key={d.id} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                                        <Card className="hover:shadow-md transition-shadow border-l-4 border-l-yellow-400">
                                            <CardContent className="flex items-center justify-between p-4">
                                                <div className="flex items-center gap-4">
                                                    <div className="h-10 w-10 rounded-full bg-yellow-100 flex items-center justify-center text-yellow-600">
                                                        {getIconForType(d.type)}
                                                    </div>
                                                    <div>
                                                        <p className="font-semibold text-slate-900">{d.project_name}</p>
                                                        <p className="text-xs text-slate-500 uppercase">{d.type}</p>
                                                    </div>
                                                </div>
                                                <div className="text-right">
                                                    <p className="font-bold text-slate-900">₨ {d.amount}</p>
                                                    <Badge variant="outline" className="text-yellow-600 border-yellow-200 bg-yellow-50">
                                                        Pending
                                                    </Badge>
                                                </div>
                                            </CardContent>
                                        </Card>
                                    </motion.div>
                                ))}
                            </div>
                        )}
                    </motion.div>

                    <motion.div
                        initial={{ opacity: 0, x: -20 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ duration: 0.3, delay: 0.2 }}
                    >
                        <div className="flex items-center gap-2 mb-4">
                            <CheckCircle2 className="h-5 w-5 text-slate-400" />
                            <h2 className="text-lg font-semibold text-slate-800">Contribution History</h2>
                        </div>

                        <Card className="overflow-hidden shadow-sm">
                            <CardContent className="p-0 overflow-x-auto">
                                <table className="w-full text-sm text-left">
                                    <thead className="text-xs text-slate-500 uppercase bg-slate-50 border-b border-slate-100">
                                        <tr>
                                            <th className="px-6 py-4 font-semibold">Project / Cause</th>
                                            <th className="px-6 py-4 font-semibold">Date</th>
                                            <th className="px-6 py-4 font-semibold text-right">Amount</th>
                                            <th className="px-6 py-4 font-semibold text-right">Certificate</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {donations.length === 0 ? (
                                            <tr>
                                                <td colSpan={4} className="px-6 py-8 text-center text-slate-400">
                                                    No verified contributions yet.
                                                </td>
                                            </tr>
                                        ) : (
                                            donations.map((d) => (
                                                <tr key={d.id} className="hover:bg-slate-50 transition-colors">
                                                    <td className="px-6 py-4">
                                                        <div className="flex items-center gap-3">
                                                            <div className="p-2 bg-slate-100 rounded-md text-slate-500">
                                                                {getIconForType(d.type)}
                                                            </div>
                                                            <div>
                                                                <div className="font-medium text-slate-900">{d.project_name}</div>
                                                                <div className="text-xs text-slate-500">{d.type}</div>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td className="px-6 py-4 text-slate-600">
                                                        {new Date(d.date).toLocaleDateString()}
                                                    </td>
                                                    <td className="px-6 py-4 font-mono font-medium text-slate-900 text-right">
                                                        ₨ {d.amount}
                                                    </td>
                                                    <td className="px-6 py-4 text-right">
                                                        <Button
                                                            size="sm"
                                                            variant="ghost"
                                                            onClick={() => handleDownloadReceipt(d)}
                                                            className="text-blue-600 hover:text-blue-700 hover:bg-blue-50 h-8"
                                                        >
                                                            Download
                                                        </Button>
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </CardContent>
                        </Card>
                    </motion.div>
                </div>

                {/* Right Column (Info / Promo) */}
                <motion.div
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.3, delay: 0.3 }}
                    className="space-y-6"
                >
                    <Card className="bg-slate-900 text-white border-none shadow-xl">
                        <CardHeader>
                            <CardTitle className="text-lg">Your Impact</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            <p className="text-slate-300 text-sm leading-relaxed">
                                Every donation helps build a stronger community. Your verified contributions have funded{" "}
                                {causesSupported} of 4 core cause areas.
                            </p>
                            <div className="h-2 w-full bg-slate-800 rounded-full overflow-hidden">
                                <div
                                    className="h-full bg-blue-500 rounded-full transition-all duration-500"
                                    style={{ width: `${impactPercentage}%` }}
                                />
                            </div>
                            <p className="text-xs text-slate-400">
                                {donations.length > 0
                                    ? `Keep it up! You've completed ${donations.length} verified donation(s).`
                                    : "Make your first contribution to start tracking your community impact."}
                            </p>
                        </CardContent>
                    </Card>
                </motion.div>
            </div>
        </motion.div>
    );
}
