import cases from "../../../evals/replies.json";
import { classifyText, type ModelCaller } from "./classify";
import { isOptOut } from "../email/parse";

type Case = { text: string; intent: string; plus_ones?: number; dietary?: string[]; accept?: string[] };

export type EvalResult = {
  total: number;
  intent: number;
  plusOnes: number;
  dietary: number;
  failures: { text: string; expected: string; got: string }[];
};

/** Runs the labelled set through the SAME pipeline as production (opt-out rule first, then AI + code checks). */
export async function runEval(caller: ModelCaller, concurrency = 5): Promise<EvalResult> {
  const list = cases as Case[];
  const out: { c: Case; intent: string; plus: number; diet: string[] }[] = [];
  let i = 0;
  async function worker() {
    while (i < list.length) {
      const c = list[i++];
      if (isOptOut(c.text)) { out.push({ c, intent: "opt_out", plus: 0, diet: [] }); continue; }
      const r = await classifyText(c.text, caller, { baseMs: 1000 });
      out.push({ c, intent: r.classification.intent, plus: r.classification.plusOnes, diet: r.classification.dietary.map((d) => d.category) });
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  let iOk = 0, pOk = 0, pN = 0, dOk = 0, dN = 0;
  const failures: EvalResult["failures"] = [];
  for (const r of out) {
    const intentOk = r.intent === r.c.intent || (r.c.accept ?? []).includes(r.intent);
    if (intentOk) iOk++;
    let plusOk = true;
    if (r.c.intent === "attending" && r.c.plus_ones !== undefined && r.intent === "attending") {
      pN++;
      plusOk = r.plus === r.c.plus_ones;
      if (plusOk) pOk++;
    }
    if (r.c.dietary) {
      dN++;
      if (r.c.dietary.every((d) => r.diet.includes(d))) dOk++;
    }
    if (!intentOk || !plusOk) failures.push({ text: r.c.text, expected: `${r.c.intent}${r.c.plus_ones !== undefined ? ` +${r.c.plus_ones}` : ""}`, got: `${r.intent} +${r.plus}` });
  }
  return { total: out.length, intent: iOk / out.length, plusOnes: pN ? pOk / pN : 1, dietary: dN ? dOk / dN : 1, failures };
}
