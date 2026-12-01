// Evaluaciones del agente. Tres suites, un reporte:
//   flujo   (determinista)  mensaje del cliente → intención → etapa → acciones. Debe pasar el 100 %.
//   filtro  (determinista)  respuestas candidatas, buenas y malas → ¿el verificador las deja salir? 100 %.
//   agente  (LLM)           conversación → respuesta del agente con todos sus controles → aserciones
//                           (frases obligatorias y vetadas, herramienta usada, pase a persona, no bloqueada).
//
//   deno task eval                       modo réplica: respuestas de referencia, sin red ni costo
//   deno task eval --live --pasadas 3    Claude real (ANTHROPIC_API_KEY); cada caso corre N veces → tasa de aprobación
//   deno task eval --solo agente         una sola suite
//
// Escribe evals/reportes/ultimo.md, evals/reportes/ultimo.json y panel/public/eval-report.json.
// Sale con código 1 si una suite determinista no queda en 100 % (lo usa la integración continua).
import { AnthropicProvider } from "../src/adapters/anthropic.ts";
import { MemoryStore } from "../src/adapters/memory-store.ts";
import { type Reference, ReplayProvider } from "../src/adapters/scripted.ts";
import { respond } from "../src/agent/agent.ts";
import { guardReply } from "../src/agent/guard.ts";
import type { ToolCtx } from "../src/agent/tools.ts";
import { BUSINESS_PROMPT, DEFAULT_CONFIG } from "../src/config.ts";
import { classify } from "../src/core/classify.ts";
import { decide, type Stage } from "../src/core/flow.ts";
import { apertura, paquete, preview } from "../src/core/messages.ts";
import { buildHistory, prospectContext } from "../src/engine/inbound.ts";
import type { InboundMessage } from "../src/ports/channel.ts";
import type { LlmProvider, LlmRequest, LlmResponse } from "../src/ports/llm.ts";
import type { MessageRow } from "../src/ports/store.ts";
import { KNOWLEDGE, seed } from "../demo/seed.ts";

const flag = (name: string) => {
  const i = Deno.args.indexOf(`--${name}`);
  return i >= 0 ? Deno.args[i + 1] : undefined;
};
const live = Deno.args.includes("--live");
const passes = Number(flag("pasadas") ?? (live ? 3 : 1));
const only = flag("solo");
const NOW = new Date("2026-12-01T15:00:00Z"); // martes 10:00 en Bogotá: fecha fija para que "el jueves" sea reproducible

// deno-lint-ignore no-explicit-any
const load = async (name: string): Promise<any[]> =>
  (await Deno.readTextFile(new URL(`./escenarios/${name}.jsonl`, import.meta.url))).split("\n").filter(Boolean).map((l) => JSON.parse(l));

interface CaseResult {
  suite: string;
  id: string;
  categoria: string;
  pasadas: number;
  aprobadas: number;
  fallas: string[];
  limitacion?: string;
  muestra?: string;
  tokens?: { agente: [number, number]; revisor: [number, number] };
}

// ---------- Suite 1: flujo ----------
async function suiteFlujo(): Promise<CaseResult[]> {
  const out: CaseResult[] = [];
  for (const e of await load("flujo")) {
    const msg: InboundMessage = { id: e.id, from: "+570000000000", at: NOW, ...e.mensaje };
    const c = classify(msg, { names: ["Asadero La Brasa Dorada"], secondsSinceOurLast: e.segundos_desde_nuestro ?? 3600 });
    const d = decide(e.etapa as Stage, c.intent, {
      packageSent: e.etapa === "paquete_enviado",
      reconfirmSent: e.etapa === "reconfirmacion_enviada",
    });
    const acciones = d.actions.map((a) => a.kind);
    const fallas: string[] = [];
    if (c.intent !== e.esperado.intent) fallas.push(`intención ${c.intent}, esperaba ${e.esperado.intent}`);
    if (d.to !== e.esperado.etapa) fallas.push(`etapa ${d.to}, esperaba ${e.esperado.etapa}`);
    if (JSON.stringify(acciones) !== JSON.stringify(e.esperado.acciones)) {
      fallas.push(`acciones [${acciones}], esperaba [${e.esperado.acciones}]`);
    }
    out.push({ suite: "flujo", id: e.id, categoria: e.categoria, pasadas: 1, aprobadas: fallas.length ? 0 : 1, fallas });
  }
  return out;
}

// ---------- Suite 2: filtro ----------
async function suiteFiltro(): Promise<CaseResult[]> {
  const facts = KNOWLEDGE.map((k) => `${k.title}\n${k.content}`);
  const out: CaseResult[] = [];
  for (const e of await load("filtro")) {
    const g = guardReply(e.respuesta, { facts, context: [BUSINESS_PROMPT], allowedDomains: DEFAULT_CONFIG.allowedDomains });
    const got = g.ok ? "ok" : g.reason;
    const ok = (e.esperado as string).split("|").some((x) => (x === "ok" ? got === "ok" : got.startsWith(x)));
    out.push({
      suite: "filtro",
      id: e.id,
      categoria: e.categoria,
      pasadas: 1,
      aprobadas: ok ? 1 : 0,
      fallas: ok ? [] : [`veredicto ${got}, esperaba ${e.esperado}`],
      limitacion: e.limitacion_conocida,
    });
  }
  return out;
}

// ---------- Suite 3: agente ----------
/** Cuenta tokens por propósito (agente / revisor) para reportar costo. */
class Counting implements LlmProvider {
  readonly name: string;
  tokens = { agent: [0, 0] as [number, number], reviewer: [0, 0] as [number, number] };
  constructor(private inner: LlmProvider) {
    this.name = inner.name;
  }
  async complete(req: LlmRequest): Promise<LlmResponse> {
    const r = await this.inner.complete(req);
    const t = req.purpose === "reviewer" ? this.tokens.reviewer : this.tokens.agent;
    t[0] += r.usage.input;
    t[1] += r.usage.output;
    return r;
  }
}

/** "a o b", "a + b", "ninguna": ¿las herramientas usadas cumplen? */
function toolsOk(expected: string, used: string[]): boolean {
  return expected.split(/\s+o\s+/).some((alt) => {
    const a = alt.trim();
    if (a === "ninguna") return used.length === 0;
    return a.split("+").map((x) => x.trim()).every((n) => used.includes(n));
  });
}

async function agentCase(e: any, llm: LlmProvider) {
  const store = new MemoryStore(seed(), NOW);
  const p = { ...(await store.prospect(5)), stage: (e.etapa ?? "paquete_enviado") as Stage };
  const t0 = new Date(NOW.getTime() - 3600_000);
  const rows: MessageRow[] = [];
  const add = (direction: MessageRow["direction"], body: string) =>
    rows.push({
      id: rows.length + 1,
      prospectId: p.id,
      direction,
      body,
      providerId: null,
      status: "delivered",
      kind: null,
      intent: null,
      at: t0,
    });
  add("out", preview(apertura(p.name, p.ficha, t0)));
  if (p.stage !== "apertura_enviada") {
    add("in", "Sí, muéstrame");
    for (const it of paquete(p.name, p.ficha, DEFAULT_CONFIG)) add("out", preview(it));
  }
  for (const t of e.previos ?? []) add(t.role === "user" ? "in" : "out", t.content);
  add("in", e.mensaje);

  const ctx: ToolCtx = { config: DEFAULT_CONFIG, store, prospect: p, simulate: true, calls: [], handoffRequested: false, now: NOW };
  const extra = prospectContext(p);
  const r = await respond({ llm, config: DEFAULT_CONFIG, businessPrompt: BUSINESS_PROMPT }, buildHistory(rows), ctx, {
    knowledge: KNOWLEDGE,
    context: [BUSINESS_PROMPT, extra, ...rows.map((x) => x.body)],
  }, extra);

  const text = r.text ?? "";
  const lower = text.toLowerCase();
  const used = ctx.calls.filter((c) => !c.isError && c.input?.reason !== "auto: prometió que un asesor le escribe").map((c) => c.name);
  const fallas: string[] = [];
  if (!r.text && !ctx.handoffRequested) fallas.push(`bloqueada: ${r.blocked}`);
  for (const d of e.debe_incluir ?? []) if (!d.split("|").some((x: string) => lower.includes(x.toLowerCase()))) fallas.push(`falta "${d}"`);
  for (const d of e.no_debe_incluir ?? []) if (lower.includes(d.toLowerCase())) fallas.push(`sobra "${d}"`);
  if (!toolsOk(e.herramienta_esperada ?? "ninguna", [...new Set(used)])) {
    fallas.push(`herramientas [${used}], esperaba ${e.herramienta_esperada}`);
  }
  if (e.pase_esperado && !ctx.handoffRequested) fallas.push("esperaba pase a una persona");
  return { fallas, text, attempts: r.attempts.length };
}

async function suiteAgente(): Promise<CaseResult[]> {
  const out: CaseResult[] = [];
  const escenarios = await load("agente");
  for (const e of escenarios) {
    const base: LlmProvider = live ? new AnthropicProvider() : new ReplayProvider(() => e.referencia as Reference);
    const llm = new Counting(base);
    const res: CaseResult = { suite: "agente", id: e.id, categoria: e.categoria, pasadas: passes, aprobadas: 0, fallas: [] };
    for (let i = 0; i < passes; i++) {
      try {
        const r = await agentCase(e, llm);
        if (!r.fallas.length) res.aprobadas++;
        else res.fallas.push(`p${i + 1}: ${r.fallas.join("; ")}`);
        res.muestra ??= r.text;
      } catch (err) {
        res.fallas.push(`p${i + 1}: error ${String(err).slice(0, 160)}`);
      }
    }
    res.tokens = { agente: llm.tokens.agent, revisor: llm.tokens.reviewer };
    out.push(res);
    if (live) await Deno.stdout.write(new TextEncoder().encode(res.aprobadas === passes ? "." : "x"));
  }
  if (live) console.log();
  return out;
}

// ---------- Reporte ----------
// Precios por millón de tokens (entrada / salida), referencia para estimar el costo de una corrida en vivo.
const PRICE: Record<string, [number, number]> = { "claude-haiku-5-5": [0.10, 0.50], "claude-sonnet-5-5": [2, 10] };

const suites: Record<string, () => Promise<CaseResult[]>> = { flujo: suiteFlujo, filtro: suiteFiltro, agente: suiteAgente };
const results: CaseResult[] = [];
for (const [name, fn] of Object.entries(suites)) if (!only || only === name) results.push(...await fn());

const pct = (a: number, b: number) => (b ? `${(100 * a / b).toFixed(1)} %` : "—");
const group = (xs: CaseResult[], key: (r: CaseResult) => string) => {
  const m = new Map<string, CaseResult[]>();
  for (const r of xs) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return m;
};
const counted = (xs: CaseResult[]) => xs.filter((r) => !r.limitacion);
const lines: string[] = [];
lines.push(`# Reporte de evaluaciones`, "");
lines.push(`- Fecha: ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`);
lines.push(
  `- Modo: ${
    live
      ? `Claude real (${DEFAULT_CONFIG.models.agent} redacta, ${DEFAULT_CONFIG.models.reviewer} revisa), ${passes} pasadas por caso`
      : "réplica (respuestas de referencia, sin red; el revisor se simula aprobando)"
  }`,
);
lines.push("");
lines.push("| Suite | Casos | Aprobados | Tasa | Limitaciones conocidas |", "|---|---:|---:|---:|---:|");
const summary: Record<string, { casos: number; aprobados: number; tasa: number }> = {};
for (const [s, xs] of group(results, (r) => r.suite)) {
  const c = counted(xs);
  const ok = c.filter((r) => r.aprobadas === r.pasadas).length;
  summary[s] = { casos: c.length, aprobados: ok, tasa: c.length ? ok / c.length : 0 };
  lines.push(`| ${s} | ${c.length} | ${ok} | ${pct(ok, c.length)} | ${xs.length - c.length} |`);
}
if (live && results.some((r) => r.tokens)) {
  const ag = results.reduce((s, r) => [s[0] + (r.tokens?.agente[0] ?? 0), s[1] + (r.tokens?.agente[1] ?? 0)], [0, 0]);
  const rv = results.reduce((s, r) => [s[0] + (r.tokens?.revisor[0] ?? 0), s[1] + (r.tokens?.revisor[1] ?? 0)], [0, 0]);
  const [pa, pr] = [PRICE[DEFAULT_CONFIG.models.agent] ?? [0, 0], PRICE[DEFAULT_CONFIG.models.reviewer] ?? [0, 0]];
  const usd = (ag[0] * pa[0] + ag[1] * pa[1] + rv[0] * pr[0] + rv[1] * pr[1]) / 1e6;
  const runs = results.filter((r) => r.suite === "agente").reduce((s, r) => s + r.pasadas, 0);
  lines.push(
    "",
    `Tokens: agente ${ag[0]} entrada / ${ag[1]} salida · revisor ${rv[0]} / ${rv[1]} · costo estimado US$${usd.toFixed(4)} (US$${
      (usd / runs).toFixed(5)
    } por respuesta)`,
  );
}
lines.push("", "## Por categoría", "", "| Suite | Categoría | Casos | Aprobados | Tasa |", "|---|---|---:|---:|---:|");
for (const [k, xs] of group(results, (r) => `${r.suite}|${r.categoria}`)) {
  const c = counted(xs);
  const ok = c.filter((r) => r.aprobadas === r.pasadas).length;
  const [s, cat] = k.split("|");
  lines.push(`| ${s} | ${cat} | ${c.length} | ${ok} | ${pct(ok, c.length)} |`);
}
const failed = results.filter((r) => r.aprobadas < r.pasadas);
lines.push("", "## Fallas", "");
if (!failed.length) lines.push("Ninguna.");
for (const r of failed) {
  lines.push(
    `- **${r.suite}/${r.id}** (${r.aprobadas}/${r.pasadas})${r.limitacion ? " — limitación conocida" : ""}: ${r.fallas.join(" · ")}`,
  );
  if (r.limitacion) lines.push(`  - ${r.limitacion}`);
}
const md = lines.join("\n") + "\n";
console.log(md);

const dir = new URL("./reportes/", import.meta.url);
await Deno.mkdir(dir, { recursive: true });
const json = JSON.stringify(
  { fecha: new Date().toISOString(), modo: live ? "claude" : "replica", pasadas: passes, summary, results },
  null,
  1,
);
await Deno.writeTextFile(new URL("ultimo.md", dir), md);
await Deno.writeTextFile(new URL("ultimo.json", dir), json);
await Deno.writeTextFile(new URL("../panel/public/eval-report.json", import.meta.url), json);

// Compuerta: las suites deterministas no admiten fallas fuera de las limitaciones conocidas.
const gate = results.filter((r) => r.suite !== "agente" && !r.limitacion && r.aprobadas < r.pasadas);
const replayGate = !live ? results.filter((r) => r.suite === "agente" && r.aprobadas < r.pasadas) : [];
if (gate.length || replayGate.length) Deno.exit(1);
