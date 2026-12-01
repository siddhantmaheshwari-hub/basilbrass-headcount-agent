import { config } from "dotenv";
config({ path: ".env.local" });
import { geminiCaller } from "../src/lib/classifier/classify";
import { runEval } from "../src/lib/classifier/eval";

async function main() {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY missing in .env.local");
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  console.log(`Running classifier eval with ${model}...`);
  const r = await runEval(geminiCaller(key, model), 5);
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  console.log(`\nCases: ${r.total}\nIntent accuracy:    ${pct(r.intent)}\nPlus-ones accuracy: ${pct(r.plusOnes)}\nDietary recall:     ${pct(r.dietary)}`);
  if (r.failures.length) {
    console.log("\nFailures:");
    for (const f of r.failures) console.log(`  - "${f.text}" expected ${f.expected}, got ${f.got}`);
  }
  const pass = r.intent >= 0.9 && r.plusOnes >= 0.9;
  console.log(pass ? "\nPASS (target ≥ 90% intent and plus-ones)" : "\nBELOW TARGET (≥ 90%)");
  process.exit(pass ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
