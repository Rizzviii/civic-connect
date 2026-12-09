"use client";

import * as React from "react";
import { ChevronDown, X } from "lucide-react";
import { cn } from "@/lib/utils";

// --- Contexts ---
const DialogContext = React.createContext<{
    isOpen: boolean;
    setIsOpen: (open: boolean) => void;
}>({ isOpen: false, setIsOpen: () => {} });

interface SelectContextType {
    value: string;
    onValueChange: (value: string) => void;
    isOpen: boolean;
    setIsOpen: (open: boolean) => void;
    labels: Record<string, string>;
    registerLabel: (val: string, label: string) => void;
}

const SelectContext = React.createContext<SelectContextType>({
    value: "",
    onValueChange: () => {},
    isOpen: false,
    setIsOpen: () => {},
    labels: {},
    registerLabel: () => {},
});

// --- Dialog ---
export function Dialog({
    children,
    open,
    onOpenChange,
}: {
    children: React.ReactNode;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
}) {
    const [internalOpen, setInternalOpen] = React.useState(false);
    const isOpen = open !== undefined ? open : internalOpen;
    const setIsOpen = onOpenChange || setInternalOpen;
    return (
        <DialogContext.Provider value={{ isOpen, setIsOpen }}>
            {children}
        </DialogContext.Provider>
    );
}

export function DialogTrigger({
    children,
    asChild,
}: {
    children: React.ReactNode;
    asChild?: boolean;
}) {
    const { setIsOpen } = React.useContext(DialogContext);
    if (asChild && React.isValidElement<{ onClick?: React.MouseEventHandler }>(children)) {
        return React.cloneElement(children, {
            onClick: (e: React.MouseEvent) => {
                children.props.onClick?.(e);
                setIsOpen(true);
            },
        });
    }
    return (
        <div onClick={() => setIsOpen(true)} className="inline-block cursor-pointer">
            {children}
        </div>
    );
}

export function DialogContent({
    children,
    className,
}: {
    children: React.ReactNode;
    className?: string;
}) {
    const { isOpen, setIsOpen } = React.useContext(DialogContext);

    React.useEffect(() => {
        if (!isOpen) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") setIsOpen(false);
        };
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [isOpen, setIsOpen]);

    if (!isOpen) return null;

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
            onClick={() => setIsOpen(false)}
        >
            <div
                className={cn(
                    "bg-white rounded-xl shadow-xl p-6 w-full max-w-md max-h-[90vh] overflow-y-auto relative",
                    className
                )}
                onClick={(e) => e.stopPropagation()}
            >
                <button
                    type="button"
                    aria-label="Close"
                    onClick={() => setIsOpen(false)}
                    className="absolute top-4 right-4 rounded-md p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                >
                    <X className="h-4 w-4" />
                </button>
                {children}
            </div>
        </div>
    );
}

export function DialogHeader({
    className,
    ...props
}: React.HTMLAttributes<HTMLDivElement>) {
    return (
        <div
            className={cn("flex flex-col space-y-1.5 text-center sm:text-left mb-4 pr-6", className)}
            {...props}
        />
    );
}

export function DialogTitle({
    className,
    ...props
}: React.HTMLAttributes<HTMLHeadingElement>) {
    return (
        <h2
            className={cn("text-lg font-semibold leading-none tracking-tight", className)}
            {...props}
        />
    );
}

export function DialogFooter({
    className,
    ...props
}: React.HTMLAttributes<HTMLDivElement>) {
    return (
        <div
            className={cn("flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2 mt-4", className)}
            {...props}
        />
    );
}

// --- Select ---
export function Select({
    value,
    onValueChange,
    children,
}: {
    value: string;
    onValueChange: (val: string) => void;
    children: React.ReactNode;
}) {
    const [isOpen, setIsOpen] = React.useState(false);
    const [labels, setLabels] = React.useState<Record<string, string>>({});
    const containerRef = React.useRef<HTMLDivElement>(null);

    const registerLabel = React.useCallback((val: string, label: string) => {
        setLabels((prev) => (prev[val] === label ? prev : { ...prev, [val]: label }));
    }, []);

    React.useEffect(() => {
        if (!isOpen) return;
        const handleClickOutside = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
                setIsOpen(false);
            }
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, [isOpen]);

    return (
        <SelectContext.Provider
            value={{ value, onValueChange, isOpen, setIsOpen, labels, registerLabel }}
        >
            <div ref={containerRef} className="relative">
                {children}
            </div>
        </SelectContext.Provider>
    );
}

export function SelectTrigger({
    children,
    className,
}: {
    children: React.ReactNode;
    className?: string;
}) {
    const { isOpen, setIsOpen } = React.useContext(SelectContext);
    return (
        <button
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            className={cn(
                "flex h-9 w-full items-center justify-between rounded-md border border-slate-200 bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-slate-400 disabled:cursor-not-allowed disabled:opacity-50",
                className
            )}
        >
            {children}
            <ChevronDown className="h-4 w-4 opacity-50 ml-2 shrink-0" />
        </button>
    );
}

export function SelectValue({ placeholder }: { placeholder?: string }) {
    const { value, labels } = React.useContext(SelectContext);
    const display = value ? labels[value] || value : placeholder;
    return <span className="truncate">{display}</span>;
}

export function SelectContent({ children }: { children: React.ReactNode }) {
    const { isOpen } = React.useContext(SelectContext);
    return (
        <div
            className={cn(
                "absolute left-0 right-0 z-50 min-w-[8rem] overflow-hidden rounded-md border border-slate-200 bg-white text-slate-950 shadow-md mt-1",
                !isOpen && "hidden"
            )}
        >
            <div className="p-1">{children}</div>
        </div>
    );
}

export function SelectItem({
    value,
    children,
}: {
    value: string;
    children: React.ReactNode;
}) {
    const { value: selectedValue, onValueChange, setIsOpen, registerLabel } =
        React.useContext(SelectContext);

    React.useEffect(() => {
        if (typeof children === "string") {
            registerLabel(value, children);
        }
    }, [value, children, registerLabel]);

    return (
        <div
            onClick={() => {
                onValueChange(value);
                setIsOpen(false);
            }}
            className={cn(
                "relative flex w-full cursor-pointer select-none items-center rounded-sm py-1.5 pl-2 pr-8 text-sm outline-none hover:bg-slate-100",
                selectedValue === value && "bg-slate-100 font-medium"
            )}
        >
            {children}
        </div>
    );
}

// --- Card & Badge ---
export function Card({
    className,
    ...props
}: React.HTMLAttributes<HTMLDivElement>) {
    return (
        <div
            className={cn(
                "rounded-xl border border-slate-200 bg-white text-slate-950 shadow",
                className
            )}
            {...props}
        />
    );
}

export function CardHeader({
    className,
    ...props
}: React.HTMLAttributes<HTMLDivElement>) {
    return <div className={cn("flex flex-col space-y-1.5 p-6", className)} {...props} />;
}

export function CardTitle({
    className,
    ...props
}: React.HTMLAttributes<HTMLHeadingElement>) {
    return (
        <h3
            className={cn("font-semibold leading-none tracking-tight", className)}
            {...props}
        />
    );
}

export function CardContent({
    className,
    ...props
}: React.HTMLAttributes<HTMLDivElement>) {
    return <div className={cn("p-6 pt-0", className)} {...props} />;
}

export function Badge({
    className,
    variant = "default",
    ...props
}: React.HTMLAttributes<HTMLDivElement> & {
    variant?: "default" | "secondary" | "destructive" | "outline";
}) {
    const variants = {
        default: "border-transparent bg-blue-600 text-white hover:bg-blue-700",
        secondary: "border-transparent bg-slate-100 text-slate-900 hover:bg-slate-200",
        destructive: "border-transparent bg-red-500 text-white hover:bg-red-600",
        outline: "text-slate-950 border-slate-200",
    };
    return (
        <div
            className={cn(
                "inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-slate-950 focus:ring-offset-2",
                variants[variant],
                className
            )}
            {...props}
        />
    );
}

// --- Button & Input ---
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: "default" | "destructive" | "outline" | "secondary" | "ghost" | "link";
    size?: "default" | "sm" | "lg" | "icon";
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
    ({ className, variant = "default", size = "default", type = "button", ...props }, ref) => {
        const variants = {
            default: "bg-blue-600 text-white hover:bg-blue-700",
            destructive: "bg-red-500 text-white hover:bg-red-600",
            outline: "border border-slate-200 bg-white hover:bg-slate-100 hover:text-slate-900",
            secondary: "bg-slate-100 text-slate-900 hover:bg-slate-200",
            ghost: "hover:bg-slate-100 hover:text-slate-900",
            link: "text-blue-600 underline-offset-4 hover:underline",
        };
        const sizes = {
            default: "h-9 px-4 py-2",
            sm: "h-8 rounded-md px-3 text-xs",
            lg: "h-10 rounded-md px-8",
            icon: "h-9 w-9",
        };
        return (
            <button
                type={type}
                className={cn(
                    "inline-flex items-center justify-center whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-slate-950 disabled:pointer-events-none disabled:opacity-50",
                    variants[variant],
                    sizes[size],
                    className
                )}
                ref={ref}
                {...props}
            />
        );
    }
);
Button.displayName = "Button";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
    ({ className, type, ...props }, ref) => {
        return (
            <input
                type={type}
                className={cn(
                    "flex h-9 w-full rounded-md border border-slate-200 bg-transparent px-3 py-1 text-sm shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-slate-950 disabled:cursor-not-allowed disabled:opacity-50",
                    className
                )}
                ref={ref}
                {...props}
            />
        );
    }
);
Input.displayName = "Input";
