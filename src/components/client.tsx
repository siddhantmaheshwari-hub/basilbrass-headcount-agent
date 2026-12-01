"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Upload, LogOut, Copy, Check, Loader2, FlaskConical, Sun, Moon } from "lucide-react";

export function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.dataset.theme === "dark"), []);
  return (
    <button
      className="text-muted hover:text-ink"
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      onClick={() => {
        const next = !dark;
        setDark(next);
        document.documentElement.dataset.theme = next ? "dark" : "light";
        try { localStorage.setItem("bb-theme", next ? "dark" : "light"); } catch {}
      }}
    >
      {dark ? <Sun size={16} /> : <Moon size={16} />}
    </button>
  );
}

export function SignOut() {
  const router = useRouter();
  return (
    <button
      className="text-muted hover:text-ink"
      title="Sign out"
      onClick={async () => {
        await fetch("/api/login", { method: "DELETE" });
        router.push("/login");
      }}
    >
      <LogOut size={16} />
    </button>
  );
}

export function LoginForm({ next }: { next: string }) {
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr("");
        const r = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
        setBusy(false);
        if (r.ok) window.location.href = next || "/";
        else setErr((await r.json()).error ?? "Could not sign in");
      }}
    >
      <input className="input" type="password" autoFocus placeholder="Access code" value={code} onChange={(e) => setCode(e.target.value)} />
      {err && <p className="text-sm text-danger">{err}</p>}
      <button className="btn btn-primary w-full justify-center" disabled={busy || !code}>
        {busy && <Loader2 size={16} className="animate-spin" />} Enter
      </button>
    </form>
  );
}

export function UploadCard() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function send(file: File) {
    setBusy(true);
    setErr("");
    const fd = new FormData();
    fd.append("file", file);
    try {
      const r = await fetch("/api/upload", { method: "POST", body: fd });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "Upload failed");
      router.push(j.ok ? `/events/${j.eventId}` : `/uploads/${j.uploadId}`);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div
      className={`card p-8 text-center border-2 border-dashed transition ${drag ? "border-brass bg-brass/5" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) send(f); }}
    >
      <h2 className="font-serif text-3xl text-primary">Upload guest list</h2>
      <p className="text-muted mt-2 mb-6">Drop your Excel file here. Nothing is emailed until you review it and press Start.</p>
      <div className="flex flex-wrap gap-3 justify-center">
        <button className="btn btn-primary" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} {busy ? "Checking file…" : "Choose file"}
        </button>
        <a className="btn btn-ghost" href="/BasilBrass_Input_Template.xlsx" download>
          <Download size={16} /> Download template
        </a>
      </div>
      <input ref={input} type="file" accept=".xlsx" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) send(f); e.target.value = ""; }} />
      {err && <p className="text-danger text-sm mt-4">{err}</p>}
    </div>
  );
}

export function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button className="btn btn-ghost" onClick={async () => { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }}>
      {done ? <Check size={16} /> : <Copy size={16} />} {done ? "Copied" : "Copy"}
    </button>
  );
}

export function TurnoutForm({ eventId, initial, total }: { eventId: number; initial: number | null; total: number | null }) {
  const [v, setV] = useState(initial == null ? "" : String(initial));
  const [msg, setMsg] = useState("");
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = await fetch(`/api/events/${eventId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "turnout", turnout: v === "" ? null : Number(v) }) });
        const j = await r.json();
        setMsg(r.ok ? (v === "" ? "Cleared" : total != null ? `Saved — headcount was ${Math.abs(Number(v) - total) <= Math.max(1, Number(v)) * 0.05 ? "accurate (within 5%)" : "off by more than 5%"}` : "Saved") : j.error);
      }}
    >
      <label className="text-sm text-muted">Actual turnout after the event:</label>
      <input className="input !w-24" inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} placeholder="e.g. 47" />
      <button className="btn btn-ghost">Save</button>
      {msg && <span className="text-sm text-muted">{msg}</span>}
    </form>
  );
}

export function EvalButton() {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<null | { intent: number; plusOnes: number; total: number; failures: { text: string; expected: string; got: string }[]; error?: string }>(null);
  return (
    <div>
      <button className="btn btn-ghost" disabled={busy} onClick={async () => {
        setBusy(true);
        const r = await fetch("/api/eval", { method: "POST" });
        setRes(await r.json());
        setBusy(false);
      }}>
        {busy ? <Loader2 size={16} className="animate-spin" /> : <FlaskConical size={16} />} {busy ? "Running (about a minute)…" : "Run reply-reading test set"}
      </button>
      {res && (res.error ? <p className="text-danger text-sm mt-2">{res.error}</p> : (
        <div className="text-sm mt-3">
          <p><b>{Math.round(res.intent * 100)}%</b> attending/declined correct · <b>{Math.round(res.plusOnes * 100)}%</b> guest counts correct ({res.total} replies)</p>
          {res.failures.length > 0 && <ul className="mt-2 text-muted list-disc pl-5">{res.failures.map((f, i) => <li key={i}>&ldquo;{f.text}&rdquo; — expected {f.expected}, got {f.got}</li>)}</ul>}
        </div>
      ))}
    </div>
  );
}
