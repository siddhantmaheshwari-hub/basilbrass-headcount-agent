import { LoginForm } from "@/components/client";

import { redirect } from "next/navigation";
import { accessGateOn } from "@/middleware";

export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  if (!accessGateOn()) redirect(next || "/");
  return (
    <div className="max-w-sm mx-auto mt-16 card p-8">
      <h1 className="font-serif text-3xl text-primary">Welcome</h1>
      <p className="text-muted mb-6 mt-1">Enter the access code to manage RSVPs.</p>
      <LoginForm next={next ?? "/"} />
    </div>
  );
}
