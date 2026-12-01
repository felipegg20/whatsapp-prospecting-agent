// Webhook del proveedor de WhatsApp. Verifica la firma sobre el cuerpo crudo, responde 200 rápido y procesa en
// segundo plano (el proveedor reintenta si tardamos; la idempotencia hace inofensivos los reintentos).
import { parseEvent, verifySignature } from "../../../src/adapters/ycloud.ts";
import { handleEvent } from "../../../src/engine/inbound.ts";
import { env, productionDeps } from "../_shared/deps.ts";

const MAX_BODY = 256 * 1024;

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("método no permitido", { status: 405 });
  const raw = await req.text();
  if (raw.length > MAX_BODY) return new Response("cuerpo demasiado grande", { status: 413 });
  if (!(await verifySignature(raw, req.headers.get("YCloud-Signature"), env("YCLOUD_WEBHOOK_SECRET")))) {
    return new Response("firma inválida", { status: 401 });
  }
  let event;
  try {
    event = parseEvent(JSON.parse(raw));
  } catch {
    return new Response("json inválido", { status: 400 });
  }
  if (!event) return new Response("ignorado", { status: 200 });
  const work = handleEvent(productionDeps(), event).catch((e) => console.error("webhook_error", String(e).slice(0, 300)));
  // deno-lint-ignore no-explicit-any
  (globalThis as any).EdgeRuntime?.waitUntil(work) ?? await work;
  return new Response("ok", { status: 200 });
});
