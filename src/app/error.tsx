"use client";

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="card p-8 max-w-lg mx-auto mt-10 text-center">
      <h1 className="font-serif text-3xl text-primary">Something went wrong</h1>
      <p className="text-muted mt-2">{error.message || "An unexpected error happened."}</p>
      <p className="text-muted text-sm mt-1">No emails were sent because of this error. Your data is safe.</p>
      <div className="flex gap-2 justify-center mt-6">
        <button className="btn btn-primary" onClick={reset}>Try again</button>
        <a className="btn btn-ghost" href="/">Back to events</a>
      </div>
    </div>
  );
}
