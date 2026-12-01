"use client";

import { useEffect, useRef } from "react";

/** Accessible modal confirm (native <dialog>: focus trap + Esc to cancel). */
export function ConfirmDialog(p: {
  open: boolean;
  title: string;
  body: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (p.open && !d.open) d.showModal();
    if (!p.open && d.open) d.close();
  }, [p.open]);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => { e.preventDefault(); p.onCancel(); }}
      className="card p-0 m-auto max-w-md w-[calc(100%-2rem)] text-ink backdrop:bg-black/40 backdrop:backdrop-blur-sm"
    >
      <div className="p-6">
        <h2 className="text-lg font-semibold">{p.title}</h2>
        <div className="text-sm text-muted mt-2">{p.body}</div>
        <div className="flex justify-end gap-2 mt-6">
          <button className="btn btn-ghost" onClick={p.onCancel} autoFocus>Cancel</button>
          <button className={`btn ${p.danger ? "bg-danger text-white" : "btn-primary"}`} onClick={p.onConfirm}>{p.confirmLabel}</button>
        </div>
      </div>
    </dialog>
  );
}

/** Hover / focus card for showing a guest's full reply with the AI evidence. */
export function HoverCard({ trigger, children }: { trigger: React.ReactNode; children: React.ReactNode }) {
  return (
    <span className="relative group inline-block" tabIndex={0}>
      {trigger}
      <span
        role="tooltip"
        className="invisible opacity-0 group-hover:visible group-hover:opacity-100 group-focus:visible group-focus:opacity-100 transition absolute z-30 left-0 top-full mt-2 w-80 card p-4 shadow-xl text-sm text-ink"
      >
        {children}
      </span>
    </span>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`skeleton ${className}`} />;
}
