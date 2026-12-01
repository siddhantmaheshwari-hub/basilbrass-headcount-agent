import { handle } from "@/lib/api";
import { prodDeps } from "@/lib/agent/deps";
import { handleUpload, UserError } from "@/lib/agent/events";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  return handle(async () => {
    const form = await req.formData();
    const file = form.get("file");
    if (!file || typeof file === "string") throw new UserError("Choose an Excel file to upload.");
    if (file.size > 5 * 1024 * 1024) throw new UserError("That file is larger than 5 MB. Use the template — it should be tiny.");
    return handleUpload(prodDeps(), file.name, Buffer.from(await file.arrayBuffer()));
  });
}
