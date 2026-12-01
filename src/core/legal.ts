// Horario legal de contacto comercial (Ley 2300 de 2023):
// lunes a viernes 7:00-19:00, sábados 8:00-15:00, nunca domingos ni festivos de Colombia.
// Colombia no tiene horario de verano: Bogotá es siempre UTC-5.

const OFFSET_MS = 5 * 3600_000;
const DAY_MS = 86_400_000;

export interface BogotaTime {
  ymd: string;
  dow: number;
  minutes: number;
}

export function bogota(d: Date): BogotaTime {
  const t = new Date(d.getTime() - OFFSET_MS);
  return { ymd: t.toISOString().slice(0, 10), dow: t.getUTCDay(), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

/** Fecha/hora de Bogotá -> instante real. */
export function fromBogota(ymd: string, minutes: number): Date {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + minutes * 60_000 + OFFSET_MS);
}

const ymdOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const utcDate = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d);

function easter(y: number): number {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return utcDate(y, month, day);
}

// Ley Emiliani: estos festivos se corren al lunes siguiente si no caen en lunes.
const nextMonday = (ms: number) => ms + ((8 - new Date(ms).getUTCDay()) % 7) * DAY_MS;

const cache = new Map<number, Set<string>>();

export function holidays(year: number): Set<string> {
  const hit = cache.get(year);
  if (hit) return hit;
  const e = easter(year);
  const days = [
    utcDate(year, 1, 1),
    utcDate(year, 5, 1),
    utcDate(year, 7, 20),
    utcDate(year, 8, 7),
    utcDate(year, 12, 8),
    utcDate(year, 12, 25),
    ...[[1, 6], [3, 19], [6, 29], [8, 15], [10, 12], [11, 1], [11, 11]].map(([m, d]) => nextMonday(utcDate(year, m, d))),
    e - 3 * DAY_MS,
    e - 2 * DAY_MS, // jueves y viernes santo
    e + 43 * DAY_MS,
    e + 64 * DAY_MS,
    e + 71 * DAY_MS, // Ascensión, Corpus Christi, Sagrado Corazón (ya en lunes)
  ];
  const set = new Set(days.map(ymdOf));
  cache.set(year, set);
  return set;
}

export const isHoliday = (ymd: string) => holidays(Number(ymd.slice(0, 4))).has(ymd);

/** [apertura, cierre) en minutos del día, o null si ese día no se puede escribir. */
export function legalWindow(ymd: string): [number, number] | null {
  if (isHoliday(ymd)) return null;
  const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay();
  if (dow >= 1 && dow <= 5) return [7 * 60, 19 * 60];
  if (dow === 6) return [8 * 60, 15 * 60];
  return null;
}

export function isLegal(d: Date): boolean {
  const b = bogota(d);
  const w = legalWindow(b.ymd);
  return !!w && b.minutes >= w[0] && b.minutes < w[1];
}

/**
 * Primer instante legal para un envío. Si ya es legal, es `from`.
 * Si no, la apertura del siguiente día hábil + `marginMin` (7:30 entre semana, 8:30 el sábado).
 */
export function nextLegalSlot(from: Date, marginMin = 30): Date {
  if (isLegal(from)) return from;
  const b = bogota(from);
  let day = b.ymd;
  for (let i = 0; i < 15; i++) {
    const w = legalWindow(day);
    if (w) {
      const at = fromBogota(day, w[0] + marginMin);
      if (at.getTime() > from.getTime()) return at;
    }
    day = ymdOf(Date.parse(`${day}T00:00:00Z`) + DAY_MS);
  }
  throw new Error(`sin horario legal en 15 días desde ${from.toISOString()}`);
}

const WINDOW_MS = 24 * 3600_000;
const WINDOW_MARGIN_MS = 30 * 60_000; // no se apuesta al último minuto de la ventana

/**
 * Para responderle a un cliente sin plantilla: primera hora legal que todavía cae dentro de la ventana
 * de 24 h que abrió su último mensaje. null si ya no cabe (p. ej. un sí del sábado en la tarde).
 */
export function slotInsideWindow(inboundAt: Date, now = new Date()): Date | null {
  const slot = nextLegalSlot(new Date(Math.max(now.getTime(), inboundAt.getTime()) + 20_000));
  return slot.getTime() <= inboundAt.getTime() + WINDOW_MS - WINDOW_MARGIN_MS ? slot : null;
}

/**
 * Hora para el recordatorio del paquete DENTRO de la ventana de 24 h que abrió el "sí" del cliente (mensaje de sesión:
 * gratis, con botones e imagen). Idealmente 20 h después; si esa hora no es legal, la legal más cercana que quepa
 * (antes del cierre de la ventana y al menos 8 h después). null = no cabe: irá con plantilla por el seguimiento normal.
 */
export function slotRecordatorio(inboundAt: Date): Date | null {
  const t0 = inboundAt.getTime();
  const limite = t0 + WINDOW_MS - 45 * 60_000;
  const ideal = new Date(t0 + 20 * 3600_000);
  if (isLegal(ideal)) return ideal;
  const despues = nextLegalSlot(ideal);
  if (despues.getTime() <= limite) return despues;
  for (let t = ideal.getTime(); t >= t0 + 8 * 3600_000; t -= 30 * 60_000) if (isLegal(new Date(t))) return new Date(t);
  return null;
}

export const windowOpen = (lastInboundAt: Date | null, at: Date) =>
  !!lastInboundAt && at.getTime() < lastInboundAt.getTime() + WINDOW_MS - 60_000;

/** Saludo según la hora de Bogotá. */
export function saludo(d: Date): string {
  const m = bogota(d).minutes;
  return m < 12 * 60 ? "buenos días" : m < 18 * 60 ? "buenas tardes" : "buenas noches";
}
