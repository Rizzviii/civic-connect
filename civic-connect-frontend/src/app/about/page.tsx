export default function About() {
    return (
        <div className="max-w-3xl mx-auto space-y-8">
            <h1 className="text-4xl font-bold text-slate-800 border-b-2 border-blue-500 pb-2">
                About CivicConnect
            </h1>

            <div className="space-y-4 text-lg text-slate-700 leading-relaxed">
                <p>
                    At <strong>CivicConnect</strong>, we believe that an empowered community is a thriving community.
                    Founded in 2025, our mission is to bridging the gap between citizens and local authorities,
                    making it easier than ever to report issues, track resolutions, and foster a transparent environment.
                </p>

                <h2 className="text-2xl font-semibold text-slate-800 pt-4">Our Mission</h2>
                <p>
                    To provide a seamless, user-friendly platform that amplifies your voice. We aim to
                    simplify the process of lodging complaints—whether it&apos;s a pothole, a broken streetlight,
                    or waste management issues—and ensure they reach the right departments efficiently.
                </p>

                <h2 className="text-2xl font-semibold text-slate-800 pt-4">Why Choose Us?</h2>
                <ul className="list-disc pl-6 space-y-2">
                    <li><strong>Transparency:</strong> Real-time tracking of your complaints.</li>
                    <li><strong>Efficiency:</strong> Direct routing to relevant authorities.</li>
                    <li><strong>Community:</strong> Building better neighborhoods together.</li>
                </ul>

                <p className="pt-6">
                    Join us in our journey to make our cities smarter, cleaner, and better for everyone.
                </p>
            </div>
        </div>
    );
}
