import type { BusinessConfig } from "../config.ts";
import type { MessagingChannel } from "../ports/channel.ts";
import type { LlmProvider } from "../ports/llm.ts";
import type { Store } from "../ports/store.ts";

/** Todo lo que el motor necesita, inyectado. Cambiar de proveedor = cambiar un adaptador aquí. */
export interface Deps {
  store: Store;
  channel: MessagingChannel;
  llm: LlmProvider;
  config: BusinessConfig;
  businessPrompt: string;
  now: () => Date;
}
