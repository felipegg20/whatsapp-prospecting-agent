// Adaptador del canal para YCloud (BSP de la API de WhatsApp Business). Es el único archivo que conoce a YCloud:
// traduce `Item` al formato de la API, verifica la firma del webhook y normaliza los eventos entrantes.
// Para conectar otro proveedor (Meta Cloud API, Twilio, 360dialog) se escribe otro archivo con la misma interfaz.
import type { Item } from "../core/messages.ts";
import { ChannelAccountError, type ChannelEvent, type InboundMessage, type MessagingChannel, type SendResult } from "../ports/channel.ts";

const BASE = "https://api.ycloud.com/v2";
const enc = new TextEncoder();

export class YCloudError extends Error {
  constructor(public status: number, public body: string) {
    super(`YCloud ${status}: ${body.slice(0, 300)}`);
  }
}

/** Item -> cuerpo de /whatsapp/messages/sendDirectly. */
export function toWire(it: Item): Record<string, unknown> {
  switch (it.type) {
    case "text":
      return { type: "text", text: { body: it.body, preview_url: false } };
    case "buttons":
      return {
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: it.body },
          action: { buttons: it.buttons.map((b) => ({ type: "reply", reply: { id: b.id, title: b.title } })) },
        },
      };
    case "template":
      return {
        type: "template",
        template: {
          name: it.name,
          language: { code: "es" },
          components: [
            ...(it.header ? [{ type: "header", parameters: [{ type: "text", text: it.header }] }] : []),
            { type: "body", parameters: it.vars.map((text) => ({ type: "text", text })) },
            ...(it.buttons ?? []).map((b, i) => ({
              type: "button",
              sub_type: "quick_reply",
              index: String(i),
              parameters: [{ type: "payload", payload: b.id }],
            })),
          ],
        },
      };
  }
}

export class YCloudChannel implements MessagingChannel {
  readonly name = "ycloud";
  constructor(private apiKey: string, private from: string) {}

  async send(to: string, item: Item): Promise<SendResult> {
    try {
      const r = await this.request<{ id: string; status: string }>("POST", "/whatsapp/messages/sendDirectly", {
        from: this.from,
        to,
        ...toWire(item),
      });
      return { providerId: r.id, status: r.status === "failed" ? "failed" : "sent" };
    } catch (e) {
      // Sin saldo o llave inválida: es un problema de la cuenta, no del mensaje. La cola se detiene.
      if (e instanceof YCloudError && (e.status === 401 || (e.status === 403 && e.body.includes("BALANCE_INSUFFICIENT")))) {
        throw new ChannelAccountError(e.message);
      }
      return { providerId: "", status: "failed", error: String(e).slice(0, 300) };
    }
  }

  private async request<T>(method: string, path: string, body?: unknown, attempt = 1): Promise<T> {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: { "X-API-Key": this.apiKey, "Content-Type": "application/json", Accept: "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) return (await res.json().catch(() => ({}))) as T;
    const text = await res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      const ra = Number(res.headers.get("Retry-After"));
      const waitMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 20_000) : 500 * 2 ** attempt + Math.random() * 250;
      await new Promise((r) => setTimeout(r, waitMs));
      return this.request<T>(method, path, body, attempt + 1);
    }
    throw new YCloudError(res.status, text);
  }
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Cabecera `YCloud-Signature: t=<unix>,s=<hex>`. */
export function parseSignatureHeader(header: string | null): { t: string; s: string } | null {
  if (!header) return null;
  const parts: Record<string, string> = {};
  for (const item of header.split(",")) {
    const i = item.indexOf("=");
    if (i > 0) parts[item.slice(0, i).trim()] = item.slice(i + 1).trim();
  }
  if (!/^\d{9,11}$/.test(parts.t ?? "") || !/^[0-9a-fA-F]{64}$/.test(parts.s ?? "")) return null;
  return { t: parts.t, s: parts.s.toLowerCase() };
}

/** HMAC-SHA256 sobre `${t}.${cuerpo crudo}`, en tiempo constante y con ventana anti-repetición. */
export async function verifySignature(rawBody: string, header: string | null, secret: string, toleranceSec = 300, nowMs = Date.now()) {
  const parsed = parseSignatureHeader(header);
  if (!parsed || !secret) return false;
  if (Math.abs(nowMs / 1000 - Number(parsed.t)) > toleranceSec) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, hexToBytes(parsed.s), enc.encode(`${parsed.t}.${rawBody}`));
}

/** Comparación de secretos en tiempo constante (cabecera del worker). */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  const x = new Uint8Array(ha), y = new Uint8Array(hb);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

const e164 = (raw?: string | null) => {
  const d = (raw ?? "").replace(/\D/g, "");
  return d.length >= 8 && d.length <= 15 ? `+${d}` : "";
};

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>;

function normalizeInbound(m: Json): InboundMessage {
  const base = { id: String(m.id ?? m.wamid), from: e164(m.from), at: new Date(m.sendTime ?? Date.now()) };
  switch (m.type) {
    case "text":
      return { ...base, type: "text", text: m.text?.body ?? "" };
    case "button":
      return { ...base, type: "button", text: m.button?.text, payload: m.button?.payload };
    case "interactive": {
      const r = m.interactive?.button_reply ?? m.interactive?.list_reply ?? {};
      return { ...base, type: "button", text: r.title, payload: r.id };
    }
    case "reaction":
      return { ...base, type: "reaction" };
    case "system":
    case "unsupported":
    case "request_welcome":
      return { ...base, type: "system" };
    default:
      return { ...base, type: "media", text: `[${m.type}]` };
  }
}

/** Evento del webhook de YCloud -> evento del núcleo. null = tipo que no nos interesa. */
export function parseEvent(event: Json): ChannelEvent | null {
  switch (event.type) {
    case "whatsapp.inbound_message.received":
      return { kind: "message", message: normalizeInbound(event.whatsappInboundMessage ?? {}) };
    case "whatsapp.smb.message.echoes": {
      const m = event.whatsappMessage ?? {};
      return { kind: "echo", to: e164(m.to), text: m.text?.body ?? `[${m.type}]`, at: new Date(m.createTime ?? Date.now()) };
    }
    case "whatsapp.message.updated": {
      const m = event.whatsappMessage ?? {};
      return { kind: "status", providerId: String(m.id), status: m.status, error: m.errorMessage, at: new Date() };
    }
    default:
      return null;
  }
}
