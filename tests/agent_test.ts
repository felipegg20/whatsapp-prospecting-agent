import { assert, assertEquals } from "@std/assert";
import { ScriptedProvider } from "../src/adapters/scripted.ts";
import { HANDOFF_AUTO, respond } from "../src/agent/agent.ts";
import { parseRevision } from "../src/agent/reviewer.ts";
import { type GuardResult } from "../src/agent/guard.ts";
import { withRescue } from "../src/agent/rescue.ts";
import type { ToolCtx } from "../src/agent/tools.ts";
import { BUSINESS_PROMPT, DEFAULT_CONFIG } from "../src/config.ts";
import type { Block, LlmRequest } from "../src/ports/llm.ts";
import { KNOWLEDGE } from "../demo/seed.ts";
import { makeDeps, TUE_10AM } from "./helpers.ts";

const pass = (raw: string) => ({ raw, inputTokens: 1, outputTokens: 1, transcript: [] as Block[] });
const ok = (raw: string): GuardResult =>
  raw.includes("MALO")
    ? { ok: false, reason: "precio_sin_respaldo:$1" }
    : raw.includes("<mensaje>")
    ? { ok: true, text: raw, warnings: raw.includes("largo") ? ["largo:80"] : [] }
    : { ok: false, reason: "sin_etiquetas_mensaje" };

Deno.test("segundo intento: sin etiquetas -> reintenta con la instrucción y sale el texto", async () => {
  const seen: Block[][] = [];
  const outs = ["texto suelto", "<mensaje>bien</mensaje>"];
  const r = await withRescue(
    [{ role: "user", content: "hola" }],
    (m) => {
      seen.push(m);
      return Promise.resolve(pass(outs[seen.length - 1]));
    },
    ok,
    () => false,
  );
  assertEquals(r.text, "<mensaje>bien</mensaje>");
  assert(String(seen[1].at(-1)?.content).startsWith("[Revisión interna]"));
});

Deno.test("segundo intento: si sale peor se queda el primero; si los dos fallan, no sale nada", async () => {
  const both = await withRescue(
    [],
    (() => {
      let n = 0;
      return () => Promise.resolve(pass(++n === 1 ? "<mensaje>largo</mensaje>" : "suelto"));
    })(),
    ok,
    () => false,
  );
  assertEquals(both.text, "<mensaje>largo</mensaje>");
  const none = await withRescue([], () => Promise.resolve(pass("suelto")), ok, () => false);
  assertEquals(none.text, null);
  assertEquals(none.attempts.length, 2);
});

Deno.test("revisor: rechaza -> segundo intento con el motivo; lo que el filtro bloquea no llega al revisor", async () => {
  let reviews = 0;
  const r = await withRescue(
    [],
    (() => {
      let n = 0;
      return () => Promise.resolve(pass(++n === 1 ? "<mensaje>mala</mensaje>" : "<mensaje>buena</mensaje>"));
    })(),
    ok,
    () => false,
    (t) => {
      reviews++;
      return Promise.resolve(t.includes("mala") ? { ok: false, motivo: "no responde" } : { ok: true });
    },
  );
  assertEquals(r.text, "<mensaje>buena</mensaje>");
  assertEquals(r.attempts[0].verdict, "revision:no responde");
  assertEquals(reviews, 2);
  reviews = 0;
  await withRescue([], () => Promise.resolve(pass("<mensaje>MALO</mensaje>")), ok, () => false, () => {
    reviews++;
    return Promise.resolve({ ok: true });
  });
  assertEquals(reviews, 0, "no se paga una revisión por algo que el código ya bloqueó");
});

Deno.test("revisor: lee su JSON; si no se entiende, no hay veredicto", () => {
  assertEquals(parseRevision('{"enviar": false, "problema": "inventa", "promete_contacto": false}'), {
    ok: false,
    motivo: "inventa",
    prometeContacto: false,
  });
  assert(parseRevision("no sé").error);
});

const ctxOf = (store: ToolCtx["store"]): ToolCtx => ({
  config: DEFAULT_CONFIG,
  store,
  prospect: null,
  simulate: true,
  calls: [],
  handoffRequested: false,
  now: TUE_10AM,
});
const respaldo = { knowledge: KNOWLEDGE, context: [] };

Deno.test("agente: herramientas reales, cifra respaldada por la herramienta, revisor aprueba", async () => {
  const llm = new ScriptedProvider((req: LlmRequest) => {
    if (req.purpose === "reviewer") return '{"enviar": true, "problema": "", "promete_contacto": false}';
    const answered = req.messages.some((m) => Array.isArray(m.content));
    return answered
      ? "<mensaje>Vale $450.000, pago único. ¿Le muestro cómo funciona?</mensaje>"
      : [{ type: "tool_use", id: "t1", name: "get_business_info", input: { query: "precio" } }];
  });
  const { store } = makeDeps();
  const ctx = ctxOf(store);
  const r = await respond(
    { llm, config: DEFAULT_CONFIG, businessPrompt: BUSINESS_PROMPT },
    [{ role: "user", content: "¿cuánto vale?" }],
    ctx,
    respaldo,
  );
  assertEquals(r.text, "Vale $450.000, pago único. ¿Le muestro cómo funciona?");
  assertEquals(ctx.calls.map((c) => c.name), ["get_business_info"]);
  assertEquals(llm.calls.filter((c) => c.purpose === "reviewer").length, 1);
});

Deno.test("agente: promete contacto sin llamar handoff -> el motor hace el pase", async () => {
  const llm = new ScriptedProvider((req) =>
    req.purpose === "reviewer"
      ? '{"enviar": true, "promete_contacto": true}'
      : "<mensaje>Listo, uno de nuestros asesores le escribe por aquí.</mensaje>"
  );
  const { store } = makeDeps();
  const ctx = ctxOf(store);
  await respond(
    { llm, config: DEFAULT_CONFIG, businessPrompt: BUSINESS_PROMPT },
    [{ role: "user", content: "quiero pagar" }],
    ctx,
    respaldo,
  );
  assert(ctx.handoffRequested);
  assertEquals(ctx.handoffReason, HANDOFF_AUTO);
});

Deno.test("agente: confirma una cita sin agendarla -> se bloquea y reintenta", async () => {
  const llm = new ScriptedProvider((req, n) => {
    if (req.purpose === "reviewer") return '{"enviar": true}';
    return n === 1
      ? "<mensaje>Quedó agendada para el jueves.</mensaje>"
      : "<mensaje>¿Le queda mejor el jueves en la mañana o en la tarde?</mensaje>";
  });
  const { store } = makeDeps();
  const r = await respond(
    { llm, config: DEFAULT_CONFIG, businessPrompt: BUSINESS_PROMPT },
    [{ role: "user", content: "el jueves" }],
    ctxOf(store),
    respaldo,
  );
  assertEquals(r.attempts[0].verdict, "cita_sin_agendar");
  assertEquals(r.text, "¿Le queda mejor el jueves en la mañana o en la tarde?");
});

Deno.test("agente: revisor caído -> 'open' envía con solo el filtro; 'closed' no envía", async () => {
  const llm = new ScriptedProvider((req) => {
    if (req.purpose === "reviewer") throw new Error("API caída");
    return "<mensaje>Vale $450.000.</mensaje>";
  });
  const { store } = makeDeps();
  const open = await respond(
    { llm, config: DEFAULT_CONFIG, businessPrompt: "" },
    [{ role: "user", content: "precio" }],
    ctxOf(store),
    respaldo,
  );
  assertEquals(open.text, "Vale $450.000.");
  assert(open.reviewerErrors.length > 0);
  const closed = await respond(
    { llm, config: { ...DEFAULT_CONFIG, reviewerFailMode: "closed" }, businessPrompt: "" },
    [{ role: "user", content: "precio" }],
    ctxOf(store),
    respaldo,
  );
  assertEquals(closed.text, null);
});
