import { notFound } from "next/navigation";
import { getDb } from "@/db";
import { getEventView } from "@/lib/queries";
import EventClient from "./EventClient";

export const dynamic = "force-dynamic";

export default async function EventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await getEventView(getDb(), Number(id));
  if (!v) notFound();
  return <EventClient initial={JSON.parse(JSON.stringify(v))} />;
}
