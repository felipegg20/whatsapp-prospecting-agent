import { MemoryStore } from "../src/adapters/memory-store.ts";
import { ScriptedProvider } from "../src/adapters/scripted.ts";
import { SimulatorChannel } from "../src/adapters/simulator.ts";
import { BUSINESS_PROMPT, DEFAULT_CONFIG } from "../src/config.ts";
import type { Deps } from "../src/engine/deps.ts";
import type { InboundMessage } from "../src/ports/channel.ts";
import type { Block, LlmRequest } from "../src/ports/llm.ts";
import { seed } from "../demo/seed.ts";

export const TUE_10AM = new Date("2026-12-01T15:00:00Z"); // martes 10:00 en Bogotá

export function makeDeps(script: (req: LlmRequest, n: number) => Block[] | string = () => "<mensaje>Hola</mensaje>", now = TUE_10AM) {
  const clock = { now };
  const store = new MemoryStore(seed(), now);
  const channel = new SimulatorChannel();
  const llm = new ScriptedProvider(script);
  const deps: Deps = { store, channel, llm, config: DEFAULT_CONFIG, businessPrompt: BUSINESS_PROMPT, now: () => clock.now };
  return { deps, store, channel, llm, clock };
}

let seq = 0;
export const text = (from: string, t: string, at = TUE_10AM, id?: string): InboundMessage => ({
  id: id ?? `t${++seq}`,
  from,
  type: "text",
  text: t,
  at,
});
export const button = (from: string, title: string, payload: string, at = TUE_10AM): InboundMessage => ({
  id: `b${++seq}`,
  from,
  type: "button",
  text: title,
  payload,
  at,
});
