// Puerto del modelo de lenguaje. La forma de los bloques sigue la Messages API de Anthropic (texto, tool_use,
// tool_result), pero el núcleo solo depende de esta interfaz: cambiar de proveedor toca solo el adaptador.

// deno-lint-ignore no-explicit-any
export type Block = Record<string, any>;

export interface LlmMessage {
  role: "user" | "assistant";
  content: string | Block[];
}

export interface ToolSchema {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface LlmRequest {
  /** Para qué es la llamada: el adaptador de réplica y las trazas lo usan. */
  purpose: "agent" | "reviewer";
  model: string;
  system: string;
  messages: LlmMessage[];
  tools?: ToolSchema[];
  maxTokens: number;
}

export interface LlmResponse {
  content: Block[];
  stopReason: "end_turn" | "tool_use" | "max_tokens" | "refusal" | string;
  usage: { input: number; output: number };
}

export interface LlmProvider {
  readonly name: string;
  complete(req: LlmRequest): Promise<LlmResponse>;
}

export const textOf = (r: LlmResponse) => r.content.filter((b) => b.type === "text").map((b) => b.text as string).join("\n").trim();
