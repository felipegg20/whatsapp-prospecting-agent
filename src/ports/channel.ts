// Puerto de mensajería. El núcleo no conoce al proveedor de WhatsApp: recibe eventos normalizados y entrega `Item`s.
// Adaptadores: SimulatorChannel (demo y pruebas, sin cuentas) y YCloudChannel (producción).
import type { Item } from "../core/messages.ts";

/** Mensaje entrante normalizado. */
export interface InboundMessage {
  /** Id del proveedor: es la llave de idempotencia (un reintento del webhook no produce otra respuesta). */
  id: string;
  from: string;
  type: "text" | "button" | "media" | "reaction" | "system";
  text?: string;
  /** Payload del botón tocado. */
  payload?: string;
  at: Date;
}

/** Eco: una persona del negocio escribió desde la app de WhatsApp Business (modo coexistencia). */
export interface EchoEvent {
  kind: "echo";
  to: string;
  text: string;
  at: Date;
}

/** Cambio de estado de un mensaje nuestro. */
export interface StatusEvent {
  kind: "status";
  providerId: string;
  status: "sent" | "delivered" | "read" | "failed";
  error?: string;
  at: Date;
}

export type ChannelEvent = { kind: "message"; message: InboundMessage } | EchoEvent | StatusEvent;

export interface SendResult {
  providerId: string;
  status: "sent" | "failed";
  error?: string;
}

export interface MessagingChannel {
  readonly name: string;
  send(to: string, item: Item): Promise<SendResult>;
}

/** Error de cuenta (sin saldo, llave inválida): ningún envío va a salir, así que la cola se detiene. */
export class ChannelAccountError extends Error {}
