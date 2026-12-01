// Proveedores LLM sin red, para la demo, las pruebas y las evaluaciones en modo réplica.
import type { Block, LlmProvider, LlmRequest, LlmResponse } from "../ports/llm.ts";

const usage = (req: LlmRequest, out: string) => ({
  input: Math.ceil((req.system.length + JSON.stringify(req.messages).length) / 4),
  output: Math.ceil(out.length / 4),
});

/** Responde con lo que diga una función. Útil en pruebas para simular fallas puntuales. */
export class ScriptedProvider implements LlmProvider {
  readonly name = "scripted";
  calls: LlmRequest[] = [];
  constructor(private script: (req: LlmRequest, n: number) => Block[] | string) {}
  complete(req: LlmRequest): Promise<LlmResponse> {
    this.calls.push(req);
    const r = this.script(req, this.calls.length);
    const content: Block[] = typeof r === "string" ? [{ type: "text", text: r }] : r;
    const stopReason = content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn";
    return Promise.resolve({ content, stopReason, usage: usage(req, JSON.stringify(content)) });
  }
}

/** Respuesta de referencia de un escenario: qué herramientas llama el agente y qué texto escribe. */
export interface Reference {
  herramientas?: Array<{ name: string; input: Record<string, unknown> }>;
  texto: string;
}

/**
 * Réplica: el "agente" devuelve la respuesta de referencia (primero las llamadas a herramientas, después el texto) y
 * el "revisor" aprueba. Así las evaluaciones corren sin cuenta ni costo y prueban todo lo determinista que rodea al
 * modelo: herramientas reales, filtro, pase automático, máquina de estados. Con ANTHROPIC_API_KEY corren contra Claude.
 */
export class ReplayProvider implements LlmProvider {
  readonly name = "replay";
  constructor(private ref: () => Reference) {}
  complete(req: LlmRequest): Promise<LlmResponse> {
    if (req.purpose === "reviewer") {
      const out = '{"enviar": true, "problema": "", "promete_contacto": false}';
      return Promise.resolve({ content: [{ type: "text", text: out }], stopReason: "end_turn", usage: usage(req, out) });
    }
    const ref = this.ref();
    const answeredTools = req.messages.some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === "tool_result"));
    if (ref.herramientas?.length && !answeredTools) {
      const content = ref.herramientas.map((t, i) => ({ type: "tool_use", id: `toolu_${i}`, name: t.name, input: t.input }));
      return Promise.resolve({ content, stopReason: "tool_use", usage: usage(req, JSON.stringify(content)) });
    }
    return Promise.resolve({ content: [{ type: "text", text: ref.texto }], stopReason: "end_turn", usage: usage(req, ref.texto) });
  }
}
