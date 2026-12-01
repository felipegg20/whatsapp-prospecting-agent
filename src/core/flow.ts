// Máquina de estados del prospecto. Pura: no toca la base ni la red.
// Regla de oro: el paquete comercial solo sale de un "sí" explícito y una sola vez por prospecto. El LLM no decide
// transiciones: el clasificador da la intención y esta función decide la etapa siguiente y las acciones.
import type { Intent } from "./classify.ts";

export const STAGES = [
  "nuevo",
  "apertura_enviada",
  "reconfirmacion_enviada",
  "seguimiento_enviado",
  "cierre_enviado",
  "interesado",
  "paquete_enviado",
  "conversacion",
  "cita_agendada",
  "humano",
  "opt_out",
  "numero_ajeno",
  "cerrado",
  "ganado",
] as const;
export type Stage = typeof STAGES[number];

export type Action =
  | { kind: "paquete" } // propuesta comercial por plantilla determinista
  | { kind: "reconfirmacion" } // un contestador respondió: botones, una sola vez
  | { kind: "ia" } // el agente redacta la respuesta
  | { kind: "alerta"; reason: string } // una persona se entera
  | { kind: "despedida" } // cerró el ciclo
  | { kind: "despedida_no" } // opt-out: confirmación corta, nunca más se le escribe
  | { kind: "compra" } // "La quiero": respuesta fija; un asesor cierra el pago
  | { kind: "pregunta" }; // "Tengo una duda": se le pide la duda y la atiende el agente

export interface FlowCtx {
  /** Ya existe un paquete (enviado o en cola) para este prospecto. */
  packageSent: boolean;
  /** Ya se mandó la reconfirmación con botones. */
  reconfirmSent: boolean;
}

export interface Decision {
  to: Stage;
  actions: Action[];
}

const TERMINAL: Stage[] = ["opt_out", "numero_ajeno"];
const WAITING: Stage[] = ["apertura_enviada", "reconfirmacion_enviada", "seguimiento_enviado", "cierre_enviado"];
const TALKING: Stage[] = ["paquete_enviado", "conversacion", "cita_agendada"];

const stay = (s: Stage, ...actions: Action[]): Decision => ({ to: s, actions });

export function decide(stage: Stage, intent: Intent | "eco", ctx: FlowCtx): Decision {
  if (stage === "paquete_enviado" || stage === "cita_agendada") ctx = { ...ctx, packageSent: true };
  if (intent === "ignorar") return stay(stage);
  // Ya es cliente: la prospección no lo toca; el equipo se entera.
  if (stage === "ganado") return intent === "eco" ? stay(stage) : stay(stage, { kind: "alerta", reason: "cliente_escribio" });
  if (TERMINAL.includes(stage)) return stay(stage);
  if (intent === "no") return { to: "opt_out", actions: [{ kind: "despedida_no" }] };
  if (intent === "ajeno") return { to: "numero_ajeno", actions: [{ kind: "alerta", reason: "numero_ajeno" }] };
  // Una persona del equipo escribió desde la app: el bot se calla en ese chat.
  if (intent === "eco") return { to: "humano", actions: [] };
  if (intent === "sensible") return { to: "humano", actions: [{ kind: "alerta", reason: "tema_sensible" }] };

  if (stage !== "nuevo") {
    if (intent === "comprar") return { to: "humano", actions: [{ kind: "compra" }, { kind: "alerta", reason: "quiere_comprar" }] };
    if (intent === "pregunta") {
      if (stage === "humano") return stay(stage, { kind: "alerta", reason: "boton_con_asesor" });
      return { to: stage === "cita_agendada" ? stage : "conversacion", actions: [{ kind: "pregunta" }] };
    }
  }

  if (stage === "humano") return stay(stage); // lo atiende una persona: la máquina no se mete
  if (stage === "nuevo") return { to: "humano", actions: [{ kind: "alerta", reason: "escribio_sin_apertura" }] };

  const yes = (): Decision =>
    ctx.packageSent ? { to: "conversacion", actions: [{ kind: "ia" }] } : { to: "interesado", actions: [{ kind: "paquete" }] };

  if (WAITING.includes(stage)) {
    switch (intent) {
      case "si":
        return yes();
      case "cerrar":
        return { to: "cerrado", actions: [{ kind: "despedida" }] };
      case "auto":
        return stage !== "reconfirmacion_enviada" && !ctx.reconfirmSent && !ctx.packageSent
          ? { to: "reconfirmacion_enviada", actions: [{ kind: "reconfirmacion" }] }
          : stay(stage);
      case "otro":
      case "duda":
        // Hay conversación pero no un sí limpio: la atiende el agente; el paquete sigue esperando el sí.
        return { to: "conversacion", actions: [{ kind: "ia" }] };
      case "media":
        return { to: "humano", actions: [{ kind: "alerta", reason: "envio_audio_o_archivo" }] };
    }
  }

  if (stage === "interesado") {
    if (intent === "duda" || intent === "media" || intent === "otro") {
      return { to: "humano", actions: [{ kind: "alerta", reason: "escribio_esperando_paquete" }] };
    }
    return stay(stage); // el paquete ya va en camino
  }

  if (TALKING.includes(stage)) {
    const talk: Stage = stage === "cita_agendada" ? stage : "conversacion";
    switch (intent) {
      case "auto":
        return stay(stage);
      case "cerrar":
        return { to: "cerrado", actions: [{ kind: "despedida" }] };
      case "media":
        return { to: "humano", actions: [{ kind: "alerta", reason: "envio_audio_o_archivo" }] };
      case "si":
        if (!ctx.packageSent) return yes();
        return { to: talk, actions: [{ kind: "ia" }] };
      case "duda":
      case "otro":
        return { to: talk, actions: [{ kind: "ia" }] };
    }
  }

  if (stage === "cerrado") {
    if (intent === "si") return yes();
    if (intent === "auto" || intent === "cerrar") return stay(stage);
    return { to: "humano", actions: [{ kind: "alerta", reason: "escribio_tras_cierre" }] };
  }

  return { to: "humano", actions: [{ kind: "alerta", reason: `sin_regla:${stage}:${intent}` }] };
}

export type SendKind = "apertura" | "reconfirmacion" | "paquete" | "seguimiento" | "cierre";

/** Etapa después de un envío exitoso. null = el envío ya no corresponde a la etapa actual (no se manda). */
export function afterSend(stage: Stage, kind: SendKind): Stage | null {
  switch (kind) {
    case "apertura":
      return stage === "nuevo" ? "apertura_enviada" : null;
    case "reconfirmacion":
      return stage === "reconfirmacion_enviada" ? stage : null;
    case "paquete":
      return stage === "interesado" ? "paquete_enviado" : null;
    case "seguimiento":
      return stage === "apertura_enviada" || stage === "reconfirmacion_enviada" ? "seguimiento_enviado" : null;
    case "cierre":
      return stage === "seguimiento_enviado" || stage === "paquete_enviado" ? "cierre_enviado" : null;
  }
}

export type FollowUp = "seguimiento" | "cierre";

/**
 * Seguimientos automáticos por fases: solo si la fase anterior quedó ENTREGADA y no ha respondido.
 * Apertura → día 3 seguimiento → día 7 cierre. Paquete sin respuesta → día 3 cierre.
 */
export function dueFollowUp(stage: Stage, lastPhaseDelivered: boolean, daysSinceLastPhase: number, repliedSince: boolean): FollowUp | null {
  if (!lastPhaseDelivered || repliedSince) return null;
  if ((stage === "apertura_enviada" || stage === "reconfirmacion_enviada") && daysSinceLastPhase >= 3) return "seguimiento";
  if (stage === "seguimiento_enviado" && daysSinceLastPhase >= 4) return "cierre";
  if (stage === "paquete_enviado" && daysSinceLastPhase >= 3) return "cierre";
  return null;
}

/** Etapas desde las que el equipo puede registrar una venta: ya hubo contacto. */
export const VENTA_DESDE: Stage[] = STAGES.filter((s) => !["nuevo", "opt_out", "numero_ajeno", "ganado"].includes(s));

const ALL_INTENTS: Array<Intent | "eco"> = [
  "si",
  "no",
  "cerrar",
  "auto",
  "ajeno",
  "sensible",
  "otro",
  "duda",
  "media",
  "ignorar",
  "comprar",
  "pregunta",
  "eco",
];

/**
 * Todas las transiciones que el código puede producir. La base de datos las usa como lista blanca (trigger), así
 * que ni un bug en otra parte ni una escritura manual pueden saltarse el flujo. Un test verifica que la migración
 * y esta lista dicen lo mismo.
 */
export function allowedTransitions(): Array<[Stage, Stage]> {
  const pairs = new Set<string>();
  for (const s of STAGES) {
    for (const i of ALL_INTENTS) {
      for (const packageSent of [false, true]) {
        for (const reconfirmSent of [false, true]) {
          const d = decide(s, i, { packageSent, reconfirmSent });
          if (d.to !== s) pairs.add(`${s}>${d.to}`);
        }
      }
    }
    for (const k of ["apertura", "reconfirmacion", "paquete", "seguimiento", "cierre"] as SendKind[]) {
      const to = afterSend(s, k);
      if (to && to !== s) pairs.add(`${s}>${to}`);
    }
  }
  // Manuales y de herramientas: el agente agenda una cita; una persona devuelve el chat al agente o lo cierra.
  for (const p of ["conversacion>cita_agendada", "cita_agendada>humano", "humano>conversacion", "humano>cerrado", "numero_ajeno>humano"]) {
    pairs.add(p);
  }
  for (const s of VENTA_DESDE) pairs.add(`${s}>ganado`);
  return [...pairs].sort().map((p) => p.split(">") as [Stage, Stage]);
}

export const isAllowed = (from: Stage, to: Stage) => from === to || allowedTransitions().some(([a, b]) => a === from && b === to);
