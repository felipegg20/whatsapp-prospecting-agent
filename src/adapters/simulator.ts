// Canal simulado: guarda lo que se "envía" en memoria. Permite correr la demo y las pruebas sin cuenta de WhatsApp.
import { checkLimits, type Item, preview } from "../core/messages.ts";
import type { MessagingChannel, SendResult } from "../ports/channel.ts";

export interface SimulatedSend {
  to: string;
  item: Item;
  text: string;
  providerId: string;
}

export class SimulatorChannel implements MessagingChannel {
  readonly name = "simulador";
  sent: SimulatedSend[] = [];
  private seq = 0;
  /** Números que fallan al enviar (para probar reintentos y estados). */
  failing = new Set<string>();

  send(to: string, item: Item): Promise<SendResult> {
    const providerId = `sim_${++this.seq}`;
    // Las mismas reglas que aplicaría Meta: encabezado y botones dentro de los límites.
    const problems = checkLimits(item);
    if (problems.length) return Promise.resolve({ providerId, status: "failed", error: problems.join(",") });
    if (this.failing.has(to)) return Promise.resolve({ providerId, status: "failed", error: "simulado: número sin WhatsApp" });
    this.sent.push({ to, item, text: preview(item), providerId });
    return Promise.resolve({ providerId, status: "sent" });
  }
}
