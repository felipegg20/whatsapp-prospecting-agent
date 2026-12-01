// Arma las dependencias de producción a partir de variables de entorno (secretos de las Edge Functions).
import { AnthropicProvider } from "../../../src/adapters/anthropic.ts";
import { SupabaseStore } from "../../../src/adapters/supabase-store.ts";
import { YCloudChannel } from "../../../src/adapters/ycloud.ts";
import { BUSINESS_PROMPT, DEFAULT_CONFIG } from "../../../src/config.ts";
import type { Deps } from "../../../src/engine/deps.ts";

export function env(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`Falta la variable ${name}`);
  return v;
}

export function productionDeps(): Deps {
  return {
    store: new SupabaseStore(),
    channel: new YCloudChannel(env("YCLOUD_API_KEY"), env("WHATSAPP_FROM_NUMBER")),
    llm: new AnthropicProvider(env("ANTHROPIC_API_KEY")),
    config: DEFAULT_CONFIG,
    businessPrompt: BUSINESS_PROMPT,
    now: () => new Date(),
  };
}
