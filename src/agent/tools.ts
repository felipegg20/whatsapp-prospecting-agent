// Herramientas del agente. El contexto (negocio, prospecto, conversación) lo inyecta el servidor: el modelo nunca
// decide sobre qué registro actúa. Entradas validadas y truncadas; salidas cortas con el caso "sin dato" explícito.
import type { BusinessConfig } from "../config.ts";
import { bogota, legalWindow } from "../core/legal.ts";
import { fold } from "../core/text.ts";
import type { Prospect, Store } from "../ports/store.ts";
import type { ToolSchema } from "../ports/llm.ts";

export interface ToolCall {
  name: string;
  input: Record<string, unknown>;
  output: string;
  isError: boolean;
}

export interface ToolCtx {
  config: BusinessConfig;
  store: Store;
  prospect: Prospect | null;
  /** Simulador y evaluaciones: las herramientas que escriben no escriben nada. */
  simulate: boolean;
  calls: ToolCall[];
  handoffRequested: boolean;
  handoffReason?: string;
  now: Date;
}

interface ToolDef extends ToolSchema {
  // deno-lint-ignore no-explicit-any
  run: (input: any, ctx: ToolCtx) => Promise<string>;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const DAY = 86_400_000;
const STOP = new Set(["que", "como", "cual", "para", "por", "los", "las", "del", "una", "uno", "con", "eso", "esto", "tiene", "hay"]);

/** Búsqueda por palabras sobre la información oficial (en producción: full-text search de Postgres). */
export function searchKnowledge(rows: Array<{ title: string; content: string }>, query: string, limit = 3) {
  const terms = fold(query).split(/[^a-z0-9ñ]+/).filter((t) => t.length > 2 && !STOP.has(t));
  return rows
    .map((r) => {
      const hay = fold(`${r.title} ${r.content}`);
      return { r, score: terms.filter((t) => hay.includes(t.slice(0, 5))).length };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.r);
}

export type Franja = "mañana" | "tarde";

/** Próximas franjas de cita: días hábiles desde mañana; sábado solo en la mañana; sin domingos ni festivos. */
export function nextSlots(now: Date, days = 6): Array<{ fecha: string; franja: Franja }> {
  const out: Array<{ fecha: string; franja: Franja }> = [];
  let t = Date.parse(`${bogota(now).ymd}T00:00:00Z`);
  for (let found = 0; found < days;) {
    t += DAY;
    const ymd = new Date(t).toISOString().slice(0, 10);
    if (!legalWindow(ymd)) continue;
    found++;
    out.push({ fecha: ymd, franja: "mañana" });
    if (new Date(t).getUTCDay() !== 6) out.push({ fecha: ymd, franja: "tarde" });
  }
  return out;
}

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export function fechaLarga(ymd: string, franja: Franja): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  const rango = franja === "mañana" ? "en la mañana (9 a 12)" : "en la tarde (2 a 5)";
  return `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]} ${rango}`;
}

const TOOLS: Record<string, ToolDef> = {
  get_business_info: {
    name: "get_business_info",
    description: "Busca información oficial del negocio (producto, precios, garantía, entrega, cobertura, pagos). " +
      "Úsala antes de dar datos concretos que no estén ya en la información oficial. Si devuelve SIN_RESULTADOS, no inventes: usa handoff_to_human.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Qué buscar, en palabras clave" } },
      required: ["query"],
    },
    async run(input, ctx) {
      const rows = searchKnowledge(await ctx.store.knowledge(), str(input.query, 200));
      if (!rows.length) return "SIN_RESULTADOS";
      return rows.map((r) => `## ${r.title}\n${r.content}`).join("\n\n").slice(0, 4000);
    },
  },

  agendar_cita: {
    name: "agendar_cita",
    description: "Agenda la demostración de 15 minutos de un asesor en el negocio del cliente, cuando el cliente ya eligió " +
      "día y franja (mañana de 9 a 12 o tarde de 2 a 5; sábado solo mañana). Después confirma con la fecha que devuelve. " +
      "Si el cliente no ha elegido, no la llames: ofrécele dos franjas.",
    input_schema: {
      type: "object",
      properties: {
        fecha: { type: "string", description: "Día de la cita, AAAA-MM-DD" },
        franja: { type: "string", enum: ["mañana", "tarde"] },
      },
      required: ["fecha", "franja"],
    },
    async run(input, ctx) {
      const fecha = str(input.fecha, 10);
      const franja: Franja = input.franja === "tarde" ? "tarde" : "mañana";
      const validas = nextSlots(ctx.now);
      if (!validas.some((s) => s.fecha === fecha && s.franja === franja)) {
        return `FRANJA_NO_DISPONIBLE. Ofrece una de estas: ${validas.slice(0, 4).map((s) => fechaLarga(s.fecha, s.franja)).join("; ")}.`;
      }
      if (!ctx.simulate && ctx.prospect) {
        await ctx.store.addCita({ prospectId: ctx.prospect.id, fecha, franja, at: ctx.now });
        if (ctx.prospect.stage === "conversacion") await ctx.store.move(ctx.prospect.id, "cita_agendada", "agente_agendo_cita");
      }
      return `CITA_AGENDADA: ${fechaLarga(fecha, franja)}. Confírmasela al cliente con esa fecha; un asesor pasa por su negocio.`;
    },
  },

  handoff_to_human: {
    name: "handoff_to_human",
    description: "Pasa la conversación a un asesor. Úsala si el cliente quiere pagar, pide descuento o algo especial, pide " +
      "hablar con una persona, está molesto, hay una queja, un caso delicado o no tienes la información. Después despídete " +
      'brevemente: "Listo, uno de nuestros asesores le escribe por aquí."',
    input_schema: {
      type: "object",
      properties: { reason: { type: "string" } },
      required: ["reason"],
    },
    run(input, ctx) {
      ctx.handoffRequested = true;
      ctx.handoffReason = str(input.reason, 200);
      return Promise.resolve(`HANDOFF_OK: ${ctx.handoffReason}`);
    },
  },
};

export const TOOL_NAMES = Object.keys(TOOLS);

export function toolSchemas(): ToolSchema[] {
  return Object.values(TOOLS).map(({ name, description, input_schema }) => ({ name, description, input_schema }));
}

export async function runTool(name: string, input: unknown, ctx: ToolCtx): Promise<{ content: string; isError: boolean }> {
  const tool = TOOLS[name];
  const args = (input ?? {}) as Record<string, unknown>;
  // En el segundo intento el modelo puede repetir la llamada: lo que ya se hizo en este turno no se repite.
  const prev = ctx.calls.find((c) => c.name === name && JSON.stringify(c.input) === JSON.stringify(args) && !c.isError);
  if (prev) return { content: prev.output, isError: false };
  let r: { content: string; isError: boolean };
  if (!tool) r = { content: "Herramienta no disponible", isError: true };
  else {
    try {
      r = { content: await tool.run(args, ctx), isError: false };
    } catch (e) {
      r = { content: `Error interno: ${String(e).slice(0, 200)}`, isError: true };
    }
  }
  ctx.calls.push({ name, input: args, output: r.content, isError: r.isError });
  return r;
}

/** Lo que devolvieron las herramientas de datos en este turno: respalda cifras ante el filtro. */
export const toolFacts = (ctx: ToolCtx) =>
  ctx.calls.filter((c) => !c.isError && (c.name === "get_business_info" || c.name === "agendar_cita")).map((c) => c.output);
