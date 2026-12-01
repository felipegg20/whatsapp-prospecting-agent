// Puerto de persistencia. MemoryStore (demo y pruebas) y SupabaseStore (producción) cumplen el mismo contrato.
import type { Stage } from "../core/flow.ts";
import type { Ficha, Item } from "../core/messages.ts";
import type { SendKind } from "../core/flow.ts";

export interface Prospect {
  id: number;
  name: string;
  category: string | null;
  phone: string;
  ficha: Ficha;
  stage: Stage;
  stageAt: Date;
  arm: string | null;
  /** Hasta cuándo el bot calla en este chat (una persona del equipo escribió). */
  botPausedUntil: Date | null;
}

export type Direction = "in" | "out" | "human";

export interface MessageRow {
  id: number;
  prospectId: number;
  direction: Direction;
  body: string;
  /** Id del proveedor (idempotencia de entrada y estados de entrega). */
  providerId: string | null;
  status: "received" | "sent" | "delivered" | "read" | "failed";
  kind: SendKind | "ia" | "fijo" | null;
  intent: string | null;
  at: Date;
}

export interface OutboxRow {
  id: number;
  prospectId: number;
  kind: SendKind;
  items: Item[];
  sendAt: Date;
  status: "pending" | "sent" | "failed" | "cancelled";
  result: string | null;
}

export interface Alert {
  prospectId: number | null;
  reason: string;
  at: Date;
}

/** Traza de cada respuesta del agente: qué intentó, qué bloqueó cada control, herramientas, tokens y latencia. */
export interface AiTurn {
  prospectId: number;
  at: Date;
  model: string;
  attempts: Array<{ raw: string; verdict: string }>;
  text: string | null;
  blocked: string | null;
  warnings: string[];
  tools: Array<{ name: string; input: unknown; output: string }>;
  handoff: string | null;
  inputTokens: number;
  outputTokens: number;
  ms: number;
}

export interface Cita {
  prospectId: number;
  fecha: string;
  franja: "mañana" | "tarde";
  at: Date;
}

export interface KnowledgeRow {
  title: string;
  content: string;
}

export interface StageEvent {
  prospectId: number;
  from: Stage;
  to: Stage;
  event: string;
  at: Date;
}

export interface Store {
  prospects(): Promise<Prospect[]>;
  prospect(id: number): Promise<Prospect>;
  prospectByPhone(phone: string): Promise<Prospect | null>;
  /** Cambia de etapa. Rechaza transiciones fuera de la lista blanca (en Postgres lo hace un trigger). */
  move(id: number, to: Stage, event: string): Promise<void>;
  pauseBot(id: number, until: Date): Promise<void>;
  /** Variante de apertura asignada (A/B). */
  setArm(id: number, arm: string): Promise<void>;

  /** Registra un entrante. false si ese id de proveedor ya se había visto (evento duplicado). */
  recordInbound(m: Omit<MessageRow, "id">): Promise<boolean>;
  addMessage(m: Omit<MessageRow, "id">): Promise<MessageRow>;
  updateStatus(providerId: string, status: MessageRow["status"]): Promise<void>;
  messages(prospectId: number): Promise<MessageRow[]>;

  enqueue(row: Omit<OutboxRow, "id" | "status" | "result">): Promise<OutboxRow>;
  outbox(filter?: { prospectId?: number; status?: OutboxRow["status"] }): Promise<OutboxRow[]>;
  finishOutbox(id: number, status: OutboxRow["status"], result: string | null): Promise<void>;

  knowledge(): Promise<KnowledgeRow[]>;
  alert(a: Alert): Promise<void>;
  alerts(): Promise<Alert[]>;
  logTurn(t: AiTurn): Promise<void>;
  turns(): Promise<AiTurn[]>;
  tokensThisMonth(now: Date): Promise<number>;
  addCita(c: Cita): Promise<void>;
  citas(): Promise<Cita[]>;
  events(): Promise<StageEvent[]>;
}

/** Transición rechazada por la lista blanca. */
export class TransitionError extends Error {}
