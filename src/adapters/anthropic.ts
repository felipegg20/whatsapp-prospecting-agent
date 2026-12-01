// Adaptador del puerto LLM para la API de Claude (SDK oficial). Es el único archivo que conoce a Anthropic.
import Anthropic from "@anthropic-ai/sdk";
import type { LlmProvider, LlmRequest, LlmResponse } from "../ports/llm.ts";

/**
 * Configuración de razonamiento por modelo. En chat no queremos razonamiento largo: consume el presupuesto de salida
 * y sube la latencia. Haiku 5.5 acepta desactivarlo; en Sonnet 5.5 no se puede desactivar con "disabled", así que se
 * baja el esfuerzo (el revisor solo devuelve un JSON corto).
 */
function reasoningFor(model: string): Record<string, unknown> {
  if (model.startsWith("claude-haiku")) return { thinking: { type: "disabled" } };
  return { output_config: { effort: "low" } };
}

export class AnthropicProvider implements LlmProvider {
  readonly name = "anthropic";
  private client: Anthropic;

  constructor(apiKey = Deno.env.get("ANTHROPIC_API_KEY")) {
    if (!apiKey) throw new Error("Falta ANTHROPIC_API_KEY (ver .env.example)");
    // Reintentos del SDK: 429, 5xx y errores de red. Tiempo límite por llamada para no dejar colgado al worker.
    this.client = new Anthropic({ apiKey, maxRetries: 2, timeout: 45_000 });
  }

  async complete(req: LlmRequest): Promise<LlmResponse> {
    const params = {
      model: req.model,
      max_tokens: req.maxTokens,
      // Prefijo estable primero: con caché de prompt el sistema y las herramientas se cobran a una fracción.
      system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
      messages: req.messages,
      ...(req.tools?.length ? { tools: req.tools } : {}),
      ...reasoningFor(req.model),
    };
    // deno-lint-ignore no-explicit-any
    const resp = await this.client.messages.create(params as any) as any;
    return {
      content: resp.content,
      stopReason: resp.stop_reason ?? "end_turn",
      usage: {
        input: (resp.usage?.input_tokens ?? 0) + (resp.usage?.cache_read_input_tokens ?? 0) +
          (resp.usage?.cache_creation_input_tokens ?? 0),
        output: resp.usage?.output_tokens ?? 0,
      },
    };
  }
}
