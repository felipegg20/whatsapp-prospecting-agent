// Persistencia en Supabase (Postgres) para producción. Mismo contrato que MemoryStore; las garantías las pone la base:
// índice único para la idempotencia de entrada y trigger para la lista blanca de transiciones.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Stage } from "../core/flow.ts";
import type { AiTurn, Alert, Cita, KnowledgeRow, MessageRow, OutboxRow, Prospect, StageEvent, Store } from "../ports/store.ts";
import { TransitionError } from "../ports/store.ts";

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

const d = (v: string | null) => (v ? new Date(v) : null);

function must<T>(r: { data: T | null; error: { message: string; code?: string } | null }, what: string): T {
  if (r.error) {
    if (r.error.code === "P0001") throw new TransitionError(r.error.message);
    throw new Error(`${what}: ${r.error.message}`);
  }
  return r.data as T;
}

const toProspect = (r: Row): Prospect => ({
  id: r.id,
  name: r.name,
  category: r.category,
  phone: r.phone,
  ficha: { website: r.website ?? null, redes: Boolean(r.redes) },
  stage: r.stage,
  stageAt: new Date(r.stage_at),
  arm: r.arm,
  botPausedUntil: d(r.bot_paused_until),
});

const toMessage = (r: Row): MessageRow => ({
  id: r.id,
  prospectId: r.prospect_id,
  direction: r.direction,
  body: r.body,
  providerId: r.provider_id,
  status: r.status,
  kind: r.kind,
  intent: r.intent,
  at: new Date(r.at),
});

const toOutbox = (r: Row): OutboxRow => ({
  id: r.id,
  prospectId: r.prospect_id,
  kind: r.kind,
  items: r.items,
  sendAt: new Date(r.send_at),
  status: r.status,
  result: r.result,
});

const fromMessage = (m: Omit<MessageRow, "id">) => ({
  prospect_id: m.prospectId,
  direction: m.direction,
  body: m.body,
  provider_id: m.providerId,
  status: m.status,
  kind: m.kind,
  intent: m.intent,
  at: m.at.toISOString(),
});

export class SupabaseStore implements Store {
  private db: SupabaseClient;

  constructor(url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")) {
    if (!url || !key) throw new Error("Faltan SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY");
    this.db = createClient(url, key, { auth: { persistSession: false } });
  }

  async prospects() {
    return must(await this.db.from("prospects").select("*").order("id"), "prospects").map(toProspect);
  }
  async prospect(id: number) {
    return toProspect(must(await this.db.from("prospects").select("*").eq("id", id).single(), "prospect"));
  }
  async prospectByPhone(phone: string) {
    const r = must(await this.db.from("prospects").select("*").eq("phone", phone).maybeSingle(), "prospectByPhone");
    return r ? toProspect(r) : null;
  }
  async move(id: number, to: Stage, event: string) {
    const p = await this.prospect(id);
    if (p.stage === to) return;
    must(await this.db.from("prospects").update({ stage: to }).eq("id", id), "move"); // el trigger valida
    must(await this.db.from("prospect_events").insert({ prospect_id: id, from_stage: p.stage, to_stage: to, event }), "event");
  }
  async pauseBot(id: number, until: Date) {
    must(await this.db.from("prospects").update({ bot_paused_until: until.toISOString() }).eq("id", id), "pauseBot");
  }
  async setArm(id: number, arm: string) {
    must(await this.db.from("prospects").update({ arm }).eq("id", id), "setArm");
  }

  async recordInbound(m: Omit<MessageRow, "id">) {
    const r = await this.db.from("messages").insert(fromMessage(m));
    if (r.error?.code === "23505") return false; // índice único: evento repetido
    must(r, "recordInbound");
    return true;
  }
  async addMessage(m: Omit<MessageRow, "id">) {
    return toMessage(must(await this.db.from("messages").insert(fromMessage(m)).select("*").single(), "addMessage"));
  }
  async updateStatus(providerId: string, status: MessageRow["status"]) {
    must(await this.db.from("messages").update({ status }).eq("provider_id", providerId).neq("direction", "in"), "updateStatus");
  }
  async messages(prospectId: number) {
    return must(await this.db.from("messages").select("*").eq("prospect_id", prospectId).order("at").order("id"), "messages").map(
      toMessage,
    );
  }

  async enqueue(row: Omit<OutboxRow, "id" | "status" | "result">) {
    return toOutbox(
      must(
        await this.db.from("outbox").insert({
          prospect_id: row.prospectId,
          kind: row.kind,
          items: row.items,
          send_at: row.sendAt.toISOString(),
        })
          .select("*").single(),
        "enqueue",
      ),
    );
  }
  async outbox(filter: { prospectId?: number; status?: OutboxRow["status"] } = {}) {
    let q = this.db.from("outbox").select("*");
    if (filter.prospectId != null) q = q.eq("prospect_id", filter.prospectId);
    if (filter.status) q = q.eq("status", filter.status);
    return must(await q.order("send_at"), "outbox").map(toOutbox);
  }
  async finishOutbox(id: number, status: OutboxRow["status"], result: string | null) {
    must(await this.db.from("outbox").update({ status, result }).eq("id", id), "finishOutbox");
  }

  async knowledge(): Promise<KnowledgeRow[]> {
    return must(await this.db.from("knowledge").select("title, content").order("id"), "knowledge");
  }
  async alert(a: Alert) {
    must(await this.db.from("alerts").insert({ prospect_id: a.prospectId, reason: a.reason, at: a.at.toISOString() }), "alert");
  }
  async alerts() {
    return must(await this.db.from("alerts").select("*").order("at"), "alerts").map((r: Row) => ({
      prospectId: r.prospect_id,
      reason: r.reason,
      at: new Date(r.at),
    }));
  }
  async logTurn(t: AiTurn) {
    must(
      await this.db.from("ai_turns").insert({
        prospect_id: t.prospectId,
        at: t.at.toISOString(),
        model: t.model,
        attempts: t.attempts,
        text: t.text,
        blocked: t.blocked,
        warnings: t.warnings,
        tools: t.tools,
        handoff: t.handoff,
        input_tokens: t.inputTokens,
        output_tokens: t.outputTokens,
        ms: t.ms,
      }),
      "logTurn",
    );
  }
  async turns(): Promise<AiTurn[]> {
    return must(await this.db.from("ai_turns").select("*").order("at"), "turns").map((r: Row) => ({
      prospectId: r.prospect_id,
      at: new Date(r.at),
      model: r.model,
      attempts: r.attempts,
      text: r.text,
      blocked: r.blocked,
      warnings: r.warnings,
      tools: r.tools,
      handoff: r.handoff,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      ms: r.ms,
    }));
  }
  async tokensThisMonth(now: Date) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
    const rows = must(await this.db.from("ai_turns").select("input_tokens, output_tokens").gte("at", start), "tokens");
    return rows.reduce((s: number, r: Row) => s + r.input_tokens + r.output_tokens, 0);
  }
  async addCita(c: Cita) {
    must(
      await this.db.from("citas").insert({ prospect_id: c.prospectId, fecha: c.fecha, franja: c.franja, at: c.at.toISOString() }),
      "addCita",
    );
  }
  async citas(): Promise<Cita[]> {
    return must(await this.db.from("citas").select("*").order("at"), "citas").map((r: Row) => ({
      prospectId: r.prospect_id,
      fecha: r.fecha,
      franja: r.franja,
      at: new Date(r.at),
    }));
  }
  async events(): Promise<StageEvent[]> {
    return must(await this.db.from("prospect_events").select("*").order("at"), "events").map((r: Row) => ({
      prospectId: r.prospect_id,
      from: r.from_stage,
      to: r.to_stage,
      event: r.event,
      at: new Date(r.at),
    }));
  }
}
