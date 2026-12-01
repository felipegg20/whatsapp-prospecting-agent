// Límites de envío: cupo diario (aperturas + seguimientos), reparto por nicho fuera de sus horas pico, tope móvil de
// Meta en ventanas de 24 h y presupuesto de tokens. Todo puro y probado: el costo y el volumen son predecibles.
import { fold } from "./text.ts";
import { bogota, fromBogota, legalWindow } from "./legal.ts";

export type Niche = "comida" | "belleza" | "autos" | "veterinaria" | "general";

const NICHE_RULES: Array<[RegExp, Niche]> = [
  [/restaurant|cafeter|panader|pasteler|helader|hamburgues|pizzer|comida|asadero|fruteria/, "comida"],
  [/estetica|barberi|peluquer|manicura|unas|spa|belleza|maquillaje/, "belleza"],
  [/automovil|carro|moto|llanta|repuesto|lavado|lubricante|taller/, "autos"],
  [/veterinari|mascota/, "veterinaria"],
];

export function nicheOf(category: string | null): Niche {
  const c = fold(category ?? "");
  for (const [re, n] of NICHE_RULES) if (re.test(c)) return n;
  return "general";
}

const h = (hh: number, mm = 0) => hh * 60 + mm;
type Windows = { weekday: Array<[number, number]>; saturday: Array<[number, number]> };
// Ventanas en las que el dueño ya abrió pero no está en su pico (un restaurante no lee WhatsApp al mediodía).
export const WINDOWS: Record<Niche, Windows> = {
  comida: { weekday: [[h(9), h(11)], [h(14, 30), h(17, 30)]], saturday: [[h(8, 30), h(11, 30)]] },
  belleza: { weekday: [[h(8), h(10, 30)], [h(14), h(16, 30)]], saturday: [[h(8), h(10, 30)]] },
  autos: { weekday: [[h(7, 30), h(11, 30)], [h(14), h(17, 30)]], saturday: [[h(8), h(13)]] },
  veterinaria: { weekday: [[h(8, 30), h(11, 30)], [h(14), h(17, 30)]], saturday: [[h(8, 30), h(13)]] },
  general: { weekday: [[h(8), h(12)], [h(14), h(18, 30)]], saturday: [[h(8), h(14, 30)]] },
};
// Si la ventana del nicho se llena, se usa la general (comida nunca recibe en su pico del almuerzo).
const FALLBACK: Record<Niche, Windows> = {
  comida: { weekday: [[h(8), h(11)], [h(14, 30), h(18, 30)]], saturday: [[h(8), h(11, 30)], [h(13, 30), h(14, 30)]] },
  belleza: WINDOWS.general,
  autos: WINDOWS.general,
  veterinaria: WINDOWS.general,
  general: WINDOWS.general,
};

export interface PlanItem {
  id: number;
  niche: Niche;
}

/**
 * Asigna una hora a cada prospecto: separación mínima `gapMin`, nichos alternados (no diez barberías seguidas),
 * dentro del horario legal. Lo que no cabe queda sin hora.
 */
export function schedule(items: PlanItem[], ymd: string, opts: { gapMin?: number; notBefore?: Date; ocupadas?: Date[] } = {}) {
  const gap = Math.max(1, opts.gapMin ?? 1);
  const out = new Map<number, Date>();
  const legal = legalWindow(ymd);
  if (!legal || !items.length) return out;
  const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay();
  const minStart = opts.notBefore && bogota(opts.notBefore).ymd === ymd ? bogota(opts.notBefore).minutes + 1 : 0;
  const windowsOf = (n: Niche, tabla: Record<Niche, Windows>) =>
    (dow === 6 ? tabla[n].saturday : tabla[n].weekday)
      .map(([a, b]) => [Math.max(a, legal[0], minStart), Math.min(b, legal[1] - 15)] as [number, number])
      .filter(([a, b]) => b > a);

  const queues = new Map<Niche, PlanItem[]>();
  for (const it of items) queues.set(it.niche, [...(queues.get(it.niche) ?? []), it]);
  const taken: number[] = (opts.ocupadas ?? []).map((d) => bogota(d)).filter((b) => b.ymd === ymd).map((b) => b.minutes);
  const free = (m: number) => taken.every((t) => Math.abs(t - m) >= gap);

  let progress = true;
  while (progress) {
    progress = false;
    for (const [niche, q] of queues) {
      const it = q.shift();
      if (!it) continue;
      progress = true;
      let slot: number | null = null;
      for (const tabla of [WINDOWS, FALLBACK]) {
        for (const [a, b] of windowsOf(niche, tabla)) {
          for (let m = a; m < b && slot === null; m++) if (free(m)) slot = m;
        }
        if (slot !== null) break;
      }
      if (slot !== null) {
        taken.push(slot);
        out.set(it.id, fromBogota(ymd, slot));
      }
    }
  }
  return out;
}

export interface Envio {
  key: number;
  phone: string;
  at: Date;
}

/**
 * Tope de Meta en ventana móvil: en cualquier instante, las personas distintas contactadas en las 24 h anteriores no
 * pasan de `tope`. Cada envío se revisa a su hora; si no cabe se corre al primer minuto libre en que sí (dentro del
 * horario legal). Si no cabe en el día, queda null y pasa al día siguiente.
 */
export function ajustarTopeMovil(
  envios: Envio[],
  previos: Array<{ phone: string; at: Date }>,
  ymd: string,
  tope: number,
): Map<number, Date | null> {
  const out = new Map<number, Date | null>();
  const legal = legalWindow(ymd);
  const DIA = 86_400_000;
  const aceptados: Array<{ phone: string; t: number }> = previos.map((p) => ({ phone: p.phone, t: p.at.getTime() }));
  const minutos = new Set<number>(envios.map((e) => Math.floor(e.at.getTime() / 60_000)));
  const personas = (fin: number, phone: string) => {
    const w = new Set<string>([phone]);
    for (const a of aceptados) if (a.t > fin - DIA && a.t <= fin) w.add(a.phone);
    return w.size;
  };
  // Las ventanas solo cambian en los envíos: basta con mirar la que termina en t y las que terminan en cada envío
  // aceptado de las 24 h siguientes.
  const cabe = (t: number, phone: string) =>
    [t, ...aceptados.filter((a) => a.t > t && a.t < t + DIA).map((a) => a.t)].every((fin) => personas(fin, phone) <= tope);
  for (const e of [...envios].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    let t = e.at.getTime();
    const fin = legal ? fromBogota(ymd, legal[1]).getTime() : t + 1;
    let ok = cabe(t, e.phone);
    if (!ok) {
      minutos.delete(Math.floor(t / 60_000));
      t = Math.ceil(t / 60_000) * 60_000;
      while (t < fin && !(!minutos.has(t / 60_000) && cabe(t, e.phone))) t += 60_000;
      ok = t < fin;
    }
    if (ok) {
      aceptados.push({ phone: e.phone, t });
      minutos.add(Math.floor(t / 60_000));
      out.set(e.key, new Date(t));
    } else out.set(e.key, null);
  }
  return out;
}

export interface Cupo<T> {
  hoy: T[];
  /** No cupo hoy: pasa al siguiente día hábil, en el mismo orden. */
  despues: T[];
}

/** Cupo diario: primero los seguimientos (hasta su tope), luego las aperturas nuevas (hasta el suyo). */
export function cupoDiario<A, S>(aperturas: A[], seguimientos: S[], caps: { aperturasPorDia: number; seguimientosPorDia: number }) {
  return {
    aperturas: { hoy: aperturas.slice(0, caps.aperturasPorDia), despues: aperturas.slice(caps.aperturasPorDia) } as Cupo<A>,
    seguimientos: { hoy: seguimientos.slice(0, caps.seguimientosPorDia), despues: seguimientos.slice(caps.seguimientosPorDia) } as Cupo<S>,
  };
}

/** Presupuesto de tokens del mes. Al agotarse, el agente no se llama: el chat pasa a una persona. */
export function budgetLeft(usedThisMonth: number, monthlyBudget: number): number {
  return Math.max(0, monthlyBudget - usedThisMonth);
}
