// Pruebas de integración: motor completo con almacenamiento en memoria, canal simulado y LLM guionado.
import { assert, assertEquals, assertRejects } from "@std/assert";
import { PAYLOAD } from "../src/core/messages.ts";
import { handleEcho, handleInbound } from "../src/engine/inbound.ts";
import { planDay, runQueue } from "../src/engine/outbound.ts";
import { ChannelAccountError } from "../src/ports/channel.ts";
import { TransitionError } from "../src/ports/store.ts";
import { phoneOf } from "../demo/seed.ts";
import { button, makeDeps, text } from "./helpers.ts";

async function opened() {
  const h = makeDeps();
  await planDay(h.deps);
  h.clock.now = new Date(h.clock.now.getTime() + 10 * 3600_000); // fin de la jornada
  h.clock.now = new Date("2026-12-01T23:00:00Z"); // 18:00
  await runQueue(h.deps);
  return h;
}

Deno.test("la tanda excluye a quien no es objetivo y la cola abre a los demás", async () => {
  const { store, channel } = await opened();
  assertEquals(channel.sent.length, 11);
  assertEquals((await store.prospect(11)).stage, "nuevo", "ya tiene página web: no es prospecto");
  assertEquals((await store.prospect(1)).stage, "apertura_enviada");
});

Deno.test("un evento duplicado no produce una segunda respuesta", async () => {
  const { deps, channel } = await opened();
  const m = text(phoneOf(3), "No me interesa", deps.now(), "dup-1");
  assertEquals((await handleInbound(deps, m)).outcome, "procesado");
  const before = channel.sent.length;
  assertEquals((await handleInbound(deps, m)).outcome, "duplicado");
  assertEquals(channel.sent.length, before);
});

Deno.test("un sí produce el paquete una sola vez", async () => {
  const { deps, store, channel } = await opened();
  await handleInbound(deps, button(phoneOf(1), "Sí, muéstrame", PAYLOAD.si, deps.now()));
  await runQueue(deps);
  const n = channel.sent.length;
  await handleInbound(deps, button(phoneOf(1), "Sí, muéstrame", PAYLOAD.si, deps.now()));
  await runQueue(deps);
  assertEquals((await store.outbox({ prospectId: 1 })).filter((r) => r.kind === "paquete").length, 1);
  assert(channel.sent.length <= n + 1, "el segundo sí va al agente, no a otro paquete");
});

Deno.test("opt-out: despedida y nunca más; la cola cancela lo que tenía pendiente", async () => {
  const h = makeDeps();
  await planDay(h.deps); // encola la apertura de todos
  await handleInbound(h.deps, text(phoneOf(3), "Hola, ¿quién es?", h.deps.now())); // escribe antes de la apertura
  assertEquals((await h.store.prospect(3)).stage, "humano");
  h.clock.now = new Date("2026-12-01T23:00:00Z");
  const q = await runQueue(h.deps);
  assert(q.cancelados >= 1, "su apertura ya no corresponde y no sale");
});

Deno.test("eco del equipo: el bot se calla en ese chat y la máquina no lo devuelve al agente", async () => {
  const { deps, store, llm } = await opened();
  await handleEcho(deps, phoneOf(2), "Hola, soy del equipo", deps.now());
  assertEquals((await store.prospect(2)).stage, "humano");
  const calls = llm.calls.length;
  await handleInbound(deps, text(phoneOf(2), "¿y cuánto vale?", deps.now()));
  assertEquals(llm.calls.length, calls, "no se llamó al modelo");
});

Deno.test("agente bloqueado dos veces -> mensaje fijo, alerta y pase a persona", async () => {
  const { deps, store, channel } = await opened();
  deps.llm = new (await import("../src/adapters/scripted.ts")).ScriptedProvider((req) =>
    req.purpose === "reviewer" ? '{"enviar": true}' : "<mensaje>Le dejo la página en $99.000.</mensaje>"
  );
  await handleInbound(deps, text(phoneOf(4), "hola, ¿qué es esto?", deps.now()));
  assertEquals((await store.prospect(4)).stage, "humano");
  assertEquals(channel.sent.at(-1)?.text, "Déjeme confirmarlo con un asesor y le respondo por aquí.");
  assert((await store.alerts()).some((a) => a.reason.startsWith("ia_bloqueada:precio_sin_respaldo")));
});

Deno.test("presupuesto de tokens agotado: el agente no se llama y el chat pasa a una persona", async () => {
  const { deps, store, llm } = await opened();
  deps.config = { ...deps.config, limits: { ...deps.config.limits, tokensPorMes: 0 } };
  const calls = llm.calls.length;
  await handleInbound(deps, text(phoneOf(4), "hola, ¿qué es esto?", deps.now()));
  assertEquals(llm.calls.length, calls);
  assertEquals((await store.prospect(4)).stage, "humano");
});

Deno.test("la lista blanca de transiciones rechaza saltos que el flujo no permite", async () => {
  const { store } = makeDeps();
  await assertRejects(() => store.move(1, "paquete_enviado", "manual"), TransitionError);
});

Deno.test("sin saldo en el canal: la cola se detiene en vez de quemar la tanda", async () => {
  const h = makeDeps();
  await planDay(h.deps);
  h.deps.channel = { name: "roto", send: () => Promise.reject(new ChannelAccountError("sin saldo")) };
  h.clock.now = new Date("2026-12-01T23:00:00Z");
  const q = await runQueue(h.deps);
  assert(q.detenido);
  assertEquals((await h.store.outbox({ status: "pending" })).length, 11, "nada se marcó como fallido");
  assert((await h.store.alerts()).some((a) => a.reason === "cuenta_del_canal_bloqueada"));
});
