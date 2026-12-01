// Mensajes salientes: la tanda del día (aperturas + seguimientos con cupo y tope móvil) y la cola que la envía.
// Cada fila se vuelve a validar justo antes de salir: si la etapa cambió (p. ej. dijo "no" mientras esperaba), no sale.
import { assignArms } from "../core/experiment.ts";
import { afterSend, dueFollowUp, type SendKind } from "../core/flow.ts";
import { bogota, isLegal, legalWindow } from "../core/legal.ts";
import { ajustarTopeMovil, cupoDiario, nicheOf, schedule } from "../core/limits.ts";
import { apertura, cierre, isTarget, preview, seguimiento } from "../core/messages.ts";
import { ChannelAccountError } from "../ports/channel.ts";
import type { Prospect } from "../ports/store.ts";
import type { Deps } from "./deps.ts";

const DAY = 86_400_000;
/** Lo que el cliente pidió (su "sí") sale a cualquier hora; lo que iniciamos nosotros respeta el horario legal. */
const RESPUESTA: SendKind[] = ["paquete"];
export const ARMS = ["A", "B"];

export interface PlanResult {
  fecha: string;
  aperturas: number;
  seguimientos: number;
  /** No cupieron hoy (cupo diario o tope móvil): pasan al siguiente día hábil. */
  aplazados: number;
}

/** Arma la tanda del día. No envía: encola con hora. */
export async function planDay(deps: Deps): Promise<PlanResult> {
  const { store, config } = deps;
  const now = deps.now();
  const ymd = bogota(now).ymd;
  if (!legalWindow(ymd)) return { fecha: ymd, aperturas: 0, seguimientos: 0, aplazados: 0 };

  const all = await store.prospects();
  const pending = await store.outbox({ status: "pending" });
  const busy = new Set(pending.map((r) => r.prospectId));

  const nuevos = all.filter((p) => p.stage === "nuevo" && isTarget(p.ficha) && !busy.has(p.id));
  const follow: Array<{ p: Prospect; kind: "seguimiento" | "cierre" }> = [];
  for (const p of all) {
    if (busy.has(p.id) || p.botPausedUntil && p.botPausedUntil > now) continue;
    const msgs = await store.messages(p.id);
    const lastPhase = msgs.filter((m) => m.direction === "out" && m.kind && m.kind !== "ia" && m.kind !== "fijo").at(-1);
    if (!lastPhase) continue;
    const delivered = lastPhase.status === "delivered" || lastPhase.status === "read";
    const replied = msgs.some((m) => m.direction === "in" && m.at > lastPhase.at);
    const k = dueFollowUp(p.stage, delivered, (now.getTime() - lastPhase.at.getTime()) / DAY, replied);
    if (k) follow.push({ p, kind: k });
  }

  const cupo = cupoDiario(nuevos, follow, config.limits);
  // A/B de la apertura: parejo por segmento hasta tener datos; después Thompson sampling.
  const stats = await armStats(deps);
  const arms = assignArms(cupo.aperturas.hoy.map((p) => ({ id: p.id, segment: nicheOf(p.category) })), ARMS, stats);

  const items = [...cupo.seguimientos.hoy.map((f) => f.p), ...cupo.aperturas.hoy].map((p) => ({ id: p.id, niche: nicheOf(p.category) }));
  const times = schedule(items, ymd, { gapMin: config.limits.minutosEntreAperturas, notBefore: now });
  const previos = (await Promise.all(
    all.map(async (p) => (await store.messages(p.id)).filter((m) => m.direction === "out").map((m) => ({ phone: p.phone, at: m.at }))),
  ))
    .flat().filter((x) => x.at.getTime() > now.getTime() - DAY);
  const byId = new Map(all.map((p) => [p.id, p]));
  const envios = [...times].map(([id, at]) => ({ key: id, phone: byId.get(id)!.phone, at }));
  const final = ajustarTopeMovil(envios, previos, ymd, config.limits.topeMovil24h);

  let aperturas = 0, seguimientos = 0;
  for (const f of cupo.seguimientos.hoy) {
    const at = final.get(f.p.id);
    if (!at) continue;
    await store.enqueue({
      prospectId: f.p.id,
      kind: f.kind,
      items: [f.kind === "seguimiento" ? seguimiento(f.p.name) : cierre(f.p.name)],
      sendAt: at,
    });
    seguimientos++;
  }
  for (const p of cupo.aperturas.hoy) {
    const at = final.get(p.id);
    if (!at) continue;
    const arm = arms.get(p.id) ?? "A";
    await store.enqueue({ prospectId: p.id, kind: "apertura", items: [apertura(p.name, p.ficha, at, arm)], sendAt: at });
    await store.setArm(p.id, arm);
    aperturas++;
  }
  const aplazados = cupo.aperturas.despues.length + cupo.seguimientos.despues.length + (items.length - aperturas - seguimientos);
  return { fecha: ymd, aperturas, seguimientos, aplazados };
}

/** Enviados y respuestas humanas por brazo (las respuestas de contestadores no cuentan). */
async function armStats(deps: Deps) {
  const out = new Map(ARMS.map((a) => [a, { arm: a, enviados: 0, humanas: 0 }]));
  for (const p of await deps.store.prospects()) {
    if (!p.arm || !out.has(p.arm)) continue;
    const msgs = await deps.store.messages(p.id);
    const s = out.get(p.arm)!;
    s.enviados++;
    if (msgs.some((m) => m.direction === "in" && m.intent && !["auto", "ajeno", "ignorar"].includes(m.intent))) s.humanas++;
  }
  return [...out.values()];
}

export interface QueueResult {
  enviados: number;
  cancelados: number;
  fallidos: number;
  detenido: boolean;
}

/** Envía lo que ya tiene hora. La corre pg_cron cada minuto en producción. */
export async function runQueue(deps: Deps): Promise<QueueResult> {
  const { store, channel } = deps;
  const now = deps.now();
  const res: QueueResult = { enviados: 0, cancelados: 0, fallidos: 0, detenido: false };
  const due = (await store.outbox({ status: "pending" })).filter((r) => r.sendAt <= now).sort((a, b) =>
    a.sendAt.getTime() - b.sendAt.getTime()
  );
  for (const row of due) {
    const p = await store.prospect(row.prospectId);
    if (!RESPUESTA.includes(row.kind) && !isLegal(now)) continue; // espera la próxima hora legal
    const next = afterSend(p.stage, row.kind);
    if (!next) {
      await store.finishOutbox(row.id, "cancelled", `etapa_cambio:${p.stage}`);
      res.cancelados++;
      continue;
    }
    let ok = true;
    try {
      for (const it of row.items) {
        const r = await channel.send(p.phone, it);
        await store.addMessage({
          prospectId: p.id,
          direction: "out",
          body: preview(it),
          providerId: r.providerId || null,
          status: r.status === "sent" ? "sent" : "failed",
          kind: row.kind,
          intent: null,
          at: now,
        });
        if (r.status !== "sent") {
          ok = false;
          break;
        }
      }
    } catch (e) {
      if (e instanceof ChannelAccountError) {
        // Sin saldo o llave inválida: no se quema la tanda en fallos. Se detiene y una persona se entera.
        await store.alert({ prospectId: null, reason: "cuenta_del_canal_bloqueada", at: now });
        res.detenido = true;
        return res;
      }
      throw e;
    }
    await store.finishOutbox(row.id, ok ? "sent" : "failed", ok ? null : "envio_fallido");
    if (ok) {
      if (next !== p.stage) await store.move(p.id, next, `envio:${row.kind}`);
      res.enviados++;
    } else res.fallidos++;
  }
  return res;
}
