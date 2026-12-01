// Reparto de las aperturas de una tanda entre las variantes de un A/B.
// Mientras algún brazo tenga menos de `warmup` aperturas: al azar y parejo DENTRO de cada segmento (nunca un brazo
// por día). Después: Thompson sampling con Beta(1 + humanas, 1 + enviados − humanas) por brazo. Pura y con azar
// inyectable para poder probarla.

export interface ArmStat {
  arm: string;
  enviados: number;
  humanas: number;
}
export interface ArmItem {
  id: number;
  segment: string | null;
}
export const WARMUP = 40;

type Rnd = () => number;

function shuffle<T>(xs: T[], rnd: Rnd): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function normal(rnd: Rnd): number {
  let u = 0;
  while (u === 0) u = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd());
}

/** Gamma(shape ≥ 1, 1) por Marsaglia y Tsang. */
function gamma(shape: number, rnd: Rnd): number {
  const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number, v: number;
    do {
      x = normal(rnd);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rnd();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

export function sampleBeta(a: number, b: number, rnd: Rnd = Math.random): number {
  const x = gamma(a, rnd), y = gamma(b, rnd);
  return x / (x + y);
}

export function assignArms(
  items: ArmItem[],
  arms: string[],
  stats: ArmStat[],
  rnd: Rnd = Math.random,
  warmup = WARMUP,
): Map<number, string> {
  const out = new Map<number, string>();
  if (!arms.length) return out;
  if (arms.length === 1) {
    for (const it of items) out.set(it.id, arms[0]);
    return out;
  }
  const stat = (arm: string) => stats.find((s) => s.arm === arm) ?? { arm, enviados: 0, humanas: 0 };

  if (arms.some((a) => stat(a).enviados < warmup)) {
    // Bloques al azar por segmento; el turno sigue de un segmento al otro para que el total también quede parejo.
    let turn = Math.floor(rnd() * arms.length);
    const bySegment = new Map<string, ArmItem[]>();
    for (const it of items) bySegment.set(it.segment ?? "-", [...(bySegment.get(it.segment ?? "-") ?? []), it]);
    for (const seg of [...bySegment.keys()].sort()) {
      for (const it of shuffle(bySegment.get(seg)!, rnd)) out.set(it.id, arms[turn++ % arms.length]);
    }
    return out;
  }

  for (const it of items) {
    let best = arms[0], bestDraw = -1;
    for (const arm of arms) {
      const s = stat(arm);
      const draw = sampleBeta(1 + s.humanas, 1 + Math.max(0, s.enviados - s.humanas), rnd);
      if (draw > bestDraw) [best, bestDraw] = [arm, draw];
    }
    out.set(it.id, best);
  }
  return out;
}
