import { assert, assertEquals, assertFalse } from "@std/assert";
import { parseEvent, toWire, verifySignature } from "../src/adapters/ycloud.ts";
import { apertura, checkLimits, paquete } from "../src/core/messages.ts";
import { DEFAULT_CONFIG } from "../src/config.ts";
import { fill, MIGRATION } from "../scripts/gen_sql.ts";

async function sign(body: string, secret: string, t: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${body}`)));
  return `t=${t},s=${[...sig].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

Deno.test("firma del webhook: válida, alterada, vencida y ausente", async () => {
  const now = Date.now(), t = Math.floor(now / 1000), body = '{"id":"evt_1"}';
  const h = await sign(body, "secreto-de-prueba", t);
  assert(await verifySignature(body, h, "secreto-de-prueba", 300, now));
  assertFalse(await verifySignature(body + " ", h, "secreto-de-prueba", 300, now));
  assertFalse(await verifySignature(body, h, "otro", 300, now));
  assertFalse(await verifySignature(body, h, "secreto-de-prueba", 300, now + 301_000));
  assertFalse(await verifySignature(body, null, "secreto-de-prueba", 300, now));
});

Deno.test("eventos del proveedor -> eventos del núcleo", () => {
  const msg = parseEvent({
    type: "whatsapp.inbound_message.received",
    whatsappInboundMessage: {
      id: "m1",
      from: "573000000001",
      type: "interactive",
      interactive: { button_reply: { id: "op:si", title: "Sí, muéstrame" } },
    },
  });
  assertEquals(msg?.kind, "message");
  if (msg?.kind === "message") {
    assertEquals([msg.message.from, msg.message.type, msg.message.payload], ["+573000000001", "button", "op:si"]);
  }
  assertEquals(
    parseEvent({ type: "whatsapp.smb.message.echoes", whatsappMessage: { to: "573000000002", type: "text", text: { body: "hola" } } })
      ?.kind,
    "echo",
  );
  assertEquals(parseEvent({ type: "otro.evento" }), null);
});

Deno.test("apertura A con un nombre largo cae a la variante sin encabezado", () => {
  const it = apertura("Taller Mecánico Rueda Libre Hermanos", { website: null, redes: true });
  assertEquals(it.type === "template" && it.header, undefined);
});

Deno.test("plantillas: dentro de los límites de Meta y con payloads en los botones", () => {
  const items = [
    apertura("Asadero La Brasa Dorada", { website: null, redes: true }),
    apertura("X", { website: null, redes: false }, new Date(), "B"),
    ...paquete("Y", { website: null, redes: false }, DEFAULT_CONFIG),
  ];
  for (const it of items) assertEquals(checkLimits(it), []);
  const w = toWire(items[0]) as { template: { components: Array<{ type: string }> } };
  assertEquals(w.template.components.map((c) => c.type), ["header", "body", "button", "button"]);
});

Deno.test("la migración tiene la misma lista blanca de transiciones que el código", async () => {
  const sql = await Deno.readTextFile(MIGRATION);
  assertEquals(sql, fill(sql), "corra `deno task gen-sql`");
});
