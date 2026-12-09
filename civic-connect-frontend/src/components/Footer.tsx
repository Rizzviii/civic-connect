export default function Footer() {
    return (
        <footer className="bg-slate-100 text-slate-600 border-t border-slate-200 mt-auto">
            <div className="container mx-auto px-4 py-8 text-center">
                <p>&copy; {new Date().getFullYear()} CivicConnect. All rights reserved.</p>
            </div>
        </footer>
    );
}
