// Persistencia en memoria con las mismas garantías que la base: idempotencia por id del proveedor y lista blanca
// de transiciones (en Postgres son un índice único y un trigger). La usan la demo, las pruebas y las evaluaciones.
import { isAllowed, type Stage } from "../core/flow.ts";
import {
  type AiTurn,
  type Alert,
  type Cita,
  type KnowledgeRow,
  type MessageRow,
  type OutboxRow,
  type Prospect,
  type StageEvent,
  type Store,
  TransitionError,
} from "../ports/store.ts";

export interface Seed {
  prospects: Array<Omit<Prospect, "stage" | "stageAt" | "arm" | "botPausedUntil"> & Partial<Prospect>>;
  knowledge: KnowledgeRow[];
}

export class MemoryStore implements Store {
  private ps = new Map<number, Prospect>();
  private msgs: MessageRow[] = [];
  private seenInbound = new Set<string>();
  private box: OutboxRow[] = [];
  private kb: KnowledgeRow[];
  private als: Alert[] = [];
  private ais: AiTurn[] = [];
  private cts: Cita[] = [];
  private evs: StageEvent[] = [];
  private seq = 0;

  constructor(seed: Seed, now = new Date()) {
    for (const p of seed.prospects) {
      this.ps.set(p.id, { stage: "nuevo", stageAt: now, arm: null, botPausedUntil: null, ...p });
    }
    this.kb = seed.knowledge;
  }

  prospects() {
    return Promise.resolve([...this.ps.values()].map((p) => ({ ...p })));
  }
  prospect(id: number) {
    const p = this.ps.get(id);
    if (!p) throw new Error(`prospecto ${id} no existe`);
    return Promise.resolve({ ...p });
  }
  prospectByPhone(phone: string) {
    const p = [...this.ps.values()].find((x) => x.phone === phone);
    return Promise.resolve(p ? { ...p } : null);
  }
  move(id: number, to: Stage, event: string) {
    const p = this.ps.get(id)!;
    if (!isAllowed(p.stage, to)) return Promise.reject(new TransitionError(`${p.stage} -> ${to} no está permitida`));
    if (p.stage !== to) this.evs.push({ prospectId: id, from: p.stage, to, event, at: new Date() });
    p.stage = to;
    p.stageAt = new Date();
    return Promise.resolve();
  }
  pauseBot(id: number, until: Date) {
    this.ps.get(id)!.botPausedUntil = until;
    return Promise.resolve();
  }

  setArm(id: number, arm: string) {
    this.ps.get(id)!.arm = arm;
    return Promise.resolve();
  }

  recordInbound(m: Omit<MessageRow, "id">) {
    if (m.providerId && this.seenInbound.has(m.providerId)) return Promise.resolve(false);
    if (m.providerId) this.seenInbound.add(m.providerId);
    this.msgs.push({ ...m, id: ++this.seq });
    return Promise.resolve(true);
  }
  addMessage(m: Omit<MessageRow, "id">) {
    const row = { ...m, id: ++this.seq };
    this.msgs.push(row);
    return Promise.resolve(row);
  }
  updateStatus(providerId: string, status: MessageRow["status"]) {
    for (const m of this.msgs) if (m.providerId === providerId) m.status = status;
    return Promise.resolve();
  }
  messages(prospectId: number) {
    return Promise.resolve(
      this.msgs.filter((m) => m.prospectId === prospectId).sort((a, b) => a.at.getTime() - b.at.getTime() || a.id - b.id),
    );
  }

  enqueue(row: Omit<OutboxRow, "id" | "status" | "result">) {
    const r: OutboxRow = { ...row, id: ++this.seq, status: "pending", result: null };
    this.box.push(r);
    return Promise.resolve(r);
  }
  outbox(filter: { prospectId?: number; status?: OutboxRow["status"] } = {}) {
    return Promise.resolve(
      this.box.filter((r) =>
        (filter.prospectId == null || r.prospectId === filter.prospectId) && (!filter.status || r.status === filter.status)
      ),
    );
  }
  finishOutbox(id: number, status: OutboxRow["status"], result: string | null) {
    const r = this.box.find((x) => x.id === id)!;
    r.status = status;
    r.result = result;
    return Promise.resolve();
  }

  knowledge() {
    return Promise.resolve(this.kb);
  }
  alert(a: Alert) {
    this.als.push(a);
    return Promise.resolve();
  }
  alerts() {
    return Promise.resolve([...this.als]);
  }
  logTurn(t: AiTurn) {
    this.ais.push(t);
    return Promise.resolve();
  }
  turns() {
    return Promise.resolve([...this.ais]);
  }
  tokensThisMonth(now: Date) {
    const ym = now.toISOString().slice(0, 7);
    return Promise.resolve(
      this.ais.filter((t) => t.at.toISOString().slice(0, 7) === ym).reduce((s, t) => s + t.inputTokens + t.outputTokens, 0),
    );
  }
  addCita(c: Cita) {
    this.cts.push(c);
    return Promise.resolve();
  }
  citas() {
    return Promise.resolve([...this.cts]);
  }
  events() {
    return Promise.resolve([...this.evs]);
  }
}
