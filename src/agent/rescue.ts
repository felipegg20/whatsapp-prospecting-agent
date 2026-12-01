// Segundo intento. Si la primera salida no pasa los controles, el agente ve qué falló y escribe de nuevo (con sus
// herramientas y lo que ya consultó). Gana la mejor salida que pase. Si ninguna pasa, no sale nada y el chat pasa a
// una persona. Puro: recibe cómo correr el agente, cómo filtrar y cómo revisar.
import { better, type GuardResult, retryHint } from "./guard.ts";
import type { Block } from "../ports/llm.ts";

export interface Pasada {
  raw: string;
  inputTokens: number;
  outputTokens: number;
  transcript: Block[];
}

export interface Respuesta {
  /** Lo que se le puede enviar al cliente; null = nada. */
  text: string | null;
  /** Por qué no hay texto. */
  blocked: string | null;
  warnings: string[];
  attempts: Array<{ raw: string; verdict: string }>;
  inputTokens: number;
  outputTokens: number;
}

const verdict = (g: GuardResult) => g.ok ? (g.warnings.length ? `ok:${g.warnings.join(",")}` : "ok") : g.reason;

/**
 * `review` es la segunda capa: corre solo sobre lo que ya pasó el filtro de reglas (no se paga una llamada al
 * revisor por algo que el código ya bloqueó). Un rechazo cuenta como falla dura.
 */
export async function withRescue(
  history: Block[],
  run: (messages: Block[]) => Promise<Pasada>,
  check: (raw: string) => GuardResult,
  handedOff: () => boolean,
  review?: (text: string) => Promise<{ ok: boolean; motivo?: string }>,
): Promise<Respuesta> {
  const evaluate = async (raw: string): Promise<GuardResult> => {
    const g = check(raw);
    if (!g.ok || !review) return g;
    const rv = await review(g.text);
    return rv.ok ? g : { ok: false, reason: `revision:${rv.motivo ?? "rechazada"}`, text: g.text };
  };
  const r1 = await run(history);
  let g1 = await evaluate(r1.raw);
  // Respuesta buena sin las etiquetas: si pasa las dos capas se toma tal cual. Pedir un segundo intento por el
  // formato producía "disculpe el formato" (el modelo creía que el cliente había reclamado).
  if (!g1.ok && g1.reason === "sin_etiquetas_mensaje" && review && r1.raw.trim()) {
    const rescued = await evaluate(`<mensaje>${r1.raw.trim()}</mensaje>`);
    if (rescued.ok) g1 = rescued;
  }
  const out: Respuesta = {
    text: null,
    blocked: null,
    warnings: [],
    attempts: [{ raw: r1.raw, verdict: verdict(g1) }],
    inputTokens: r1.inputTokens,
    outputTokens: r1.outputTokens,
  };
  // Pasó a una persona sin escribir nada: salida válida, nada que rescatar.
  const silentHandoff = !g1.ok && g1.reason === "respuesta_vacia" && handedOff();
  if ((g1.ok && !g1.warnings.length) || silentHandoff) return finish(out, g1);

  const r2 = await run([...r1.transcript, { role: "user", content: retryHint(g1.ok ? g1.warnings[0] : g1.reason) }]);
  const g2 = await evaluate(r2.raw);
  out.attempts.push({ raw: r2.raw, verdict: verdict(g2) });
  out.inputTokens += r2.inputTokens;
  out.outputTokens += r2.outputTokens;
  if (g1.ok && g2.ok) return finish(out, better(g1, g2));
  return finish(out, g2.ok ? g2 : g1.ok ? g1 : g2);
}

function finish(out: Respuesta, g: GuardResult): Respuesta {
  if (g.ok) return { ...out, text: g.text, warnings: g.warnings };
  return { ...out, blocked: g.reason };
}
