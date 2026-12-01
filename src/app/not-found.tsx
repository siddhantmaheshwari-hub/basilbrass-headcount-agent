import Link from "next/link";

export default function NotFound() {
  return (
    <div className="card p-8 max-w-lg mx-auto mt-10 text-center">
      <h1 className="font-serif text-3xl text-primary">Not found</h1>
      <p className="text-muted mt-2">That event or upload doesn&apos;t exist (or was removed).</p>
      <Link className="btn btn-primary mt-6" href="/">Back to events</Link>
    </div>
  );
}
