import { assert, assertEquals, assertFalse } from "@std/assert";
import { assignArms } from "../src/core/experiment.ts";
import { bogota, holidays, isLegal, nextLegalSlot, slotInsideWindow } from "../src/core/legal.ts";
import { ajustarTopeMovil, cupoDiario, nicheOf, schedule } from "../src/core/limits.ts";

Deno.test("festivos 2026 = calendario oficial de Colombia (Ley Emiliani y Semana Santa)", () => {
  assertEquals([...holidays(2026)].sort(), [
    "2026-01-01",
    "2026-01-12",
    "2026-03-23",
    "2026-04-02",
    "2026-04-03",
    "2026-05-01",
    "2026-05-18",
    "2026-06-08",
    "2026-06-15",
    "2026-06-29",
    "2026-07-20",
    "2026-08-07",
    "2026-08-17",
    "2026-10-12",
    "2026-11-02",
    "2026-11-16",
    "2026-12-08",
    "2026-12-25",
  ]);
});

Deno.test("horario legal de contacto comercial: bordes", () => {
  const at = (iso: string) => isLegal(new Date(iso));
  assert(at("2026-10-19T12:00:00Z")); // lunes 7:00
  assertFalse(at("2026-10-19T11:59:00Z")); // lunes 6:59
  assertFalse(at("2026-10-20T00:00:00Z")); // lunes 19:00
  assert(at("2026-10-24T13:00:00Z")); // sábado 8:00
  assertFalse(at("2026-10-24T20:00:00Z")); // sábado 15:00
  assertFalse(at("2026-10-18T15:00:00Z")); // domingo
  assertFalse(at("2026-10-12T15:00:00Z")); // festivo
});

Deno.test("un sí a medianoche: la respuesta sale a primera hora y todavía dentro de la ventana de 24 h", () => {
  const yes = new Date("2026-12-02T05:00:00Z"); // miércoles 00:00
  assertEquals(nextLegalSlot(yes).toISOString(), "2026-12-02T12:30:00.000Z"); // 7:30
  assert(slotInsideWindow(yes, yes));
  // Sábado 16:00: el lunes 7:30 ya está fuera de la ventana -> no se manda solo.
  assertEquals(slotInsideWindow(new Date("2026-12-05T21:00:00Z")), null);
});

Deno.test("plan: 200 aperturas en un día hábil, una por minuto, dentro de lo legal y fuera del pico de comida", () => {
  const items = Array.from({ length: 200 }, (_, i) => ({ id: i, niche: nicheOf(i % 2 ? "Restaurante" : "Barbería") }));
  const out = schedule(items, "2026-12-01", { gapMin: 1 });
  assertEquals(out.size, 200);
  const mins = [...out.values()].map((d) => bogota(d).minutes).sort((a, b) => a - b);
  for (let i = 1; i < mins.length; i++) assert(mins[i] - mins[i - 1] >= 1);
  for (const [id, d] of out) {
    assert(isLegal(d));
    const m = bogota(d).minutes;
    if (id % 2) assert(!(m >= 12 * 60 && m < 14 * 60), "a un restaurante no se le escribe en el almuerzo");
  }
});

Deno.test("plan: domingo y festivo no programan nada", () => {
  assertEquals(schedule([{ id: 1, niche: "general" }], "2026-12-06").size, 0);
  assertEquals(schedule([{ id: 1, niche: "general" }], "2026-12-08").size, 0);
});

Deno.test("cupo diario: lo que no cabe pasa al día siguiente en orden", () => {
  const c = cupoDiario([1, 2, 3, 4, 5], ["a", "b", "c"], { aperturasPorDia: 3, seguimientosPorDia: 2 });
  assertEquals(c.aperturas, { hoy: [1, 2, 3], despues: [4, 5] });
  assertEquals(c.seguimientos, { hoy: ["a", "b"], despues: ["c"] });
});

Deno.test("tope móvil de Meta: ninguna ventana de 24 h pasa del tope; lo de ayer libera cupo a su hora", () => {
  const ayer = Array.from({ length: 10 }, (_, i) => ({ phone: `ayer${i}`, at: new Date(Date.UTC(2026, 10, 30, 14, i)) }));
  const hoy = Array.from({ length: 10 }, (_, i) => ({ key: i, phone: `hoy${i}`, at: new Date(Date.UTC(2026, 11, 1, 13, i)) }));
  const out = ajustarTopeMovil(hoy, ayer, "2026-12-01", 12);
  const acc = [...ayer.map((a) => a.at.getTime()), ...[...out.values()].filter(Boolean).map((d) => d!.getTime())].sort();
  for (const t of acc) assert(acc.filter((x) => x > t - 86_400_000 && x <= t).length <= 12);
  assertEquals([...out.values()].filter(Boolean).length, 10, "todos caben corriéndose a cuando ayer libera cupo");
});

Deno.test("A/B: parejo por segmento mientras falten datos; después Thompson manda más al que responde más", () => {
  let s = 1;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const items = Array.from({ length: 100 }, (_, i) => ({ id: i, segment: i % 2 ? "comida" : "belleza" }));
  const warm = [...assignArms(items, ["A", "B"], [], rnd).values()];
  assertEquals(warm.filter((a) => a === "A").length, 50);
  const hot = [
    ...assignArms(items, ["A", "B"], [{ arm: "A", enviados: 200, humanas: 40 }, { arm: "B", enviados: 200, humanas: 10 }], rnd).values(),
  ];
  assert(hot.filter((a) => a === "A").length > 90);
});
