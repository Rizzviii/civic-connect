import Link from "next/link";

export default function Home() {
  return (
    <div className="flex flex-col items-center justify-center space-y-12">
      {/* Hero Section */}
      <section className="text-center space-y-6 max-w-4xl pt-10">
        <h1 className="text-5xl font-extrabold text-slate-800 tracking-tight">
          Welcome to <span className="text-blue-600">CivicConnect</span>
        </h1>
        <p className="text-xl text-slate-600">
          Your direct line to a better community. Report issues, track progress, and build a safer, cleaner environment together.
        </p>
        <div className="flex gap-4 justify-center pt-4">
          <Link
            href="/auth"
            className="bg-blue-600 text-white px-8 py-3 rounded-lg font-semibold text-lg hover:bg-blue-700 transition"
          >
            Get Started
          </Link>
          <Link
            href="/about"
            className="bg-white text-blue-600 border border-blue-600 px-8 py-3 rounded-lg font-semibold text-lg hover:bg-blue-50 transition"
          >
            Learn More
          </Link>
        </div>
      </section>

      {/* Features Section */}
      <section className="grid md:grid-cols-3 gap-8 w-full">
        <div className="bg-white p-6 rounded-xl shadow-lg border border-slate-100 text-center space-y-4">
          <div className="bg-blue-100 w-16 h-16 rounded-full flex items-center justify-center mx-auto text-blue-600 text-2xl font-bold">
            1
          </div>
          <h3 className="text-xl font-bold text-slate-800">Report Issues</h3>
          <p className="text-slate-600">
            Easily file complaints about infrastructure, sanitation, or other community concerns.
          </p>
        </div>
        <div className="bg-white p-6 rounded-xl shadow-lg border border-slate-100 text-center space-y-4">
          <div className="bg-blue-100 w-16 h-16 rounded-full flex items-center justify-center mx-auto text-blue-600 text-2xl font-bold">
            2
          </div>
          <h3 className="text-xl font-bold text-slate-800">Track Progress</h3>
          <p className="text-slate-600">
            Stay updated with real-time status changes and notifications on your reports.
          </p>
        </div>
        <div className="bg-white p-6 rounded-xl shadow-lg border border-slate-100 text-center space-y-4">
          <div className="bg-blue-100 w-16 h-16 rounded-full flex items-center justify-center mx-auto text-blue-600 text-2xl font-bold">
            3
          </div>
          <h3 className="text-xl font-bold text-slate-800">Resolve & Improve</h3>
          <p className="text-slate-600">
            Collaborate with authorities to resolve issues and improve your neighborhood.
          </p>
        </div>
      </section>
    </div>
  );
}
