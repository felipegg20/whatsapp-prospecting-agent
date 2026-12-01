import { assert, assertEquals } from "@std/assert";
import { type Intent } from "../src/core/classify.ts";
import { afterSend, allowedTransitions, decide, dueFollowUp, isAllowed, STAGES } from "../src/core/flow.ts";

const INTENTS: Array<Intent | "eco"> = [
  "si",
  "no",
  "cerrar",
  "auto",
  "ajeno",
  "sensible",
  "otro",
  "duda",
  "media",
  "ignorar",
  "comprar",
  "pregunta",
  "eco",
];

Deno.test("invariante: en ninguna etapa, nada distinto de un sí produce el paquete", () => {
  for (const s of STAGES) {
    for (const i of INTENTS) {
      for (const packageSent of [false, true]) {
        for (const reconfirmSent of [false, true]) {
          const d = decide(s, i, { packageSent, reconfirmSent });
          if (d.actions.some((a) => a.kind === "paquete")) {
            assertEquals(i, "si", `${s} + ${i} produjo paquete`);
            assertEquals(packageSent, false, `${s}: paquete repetido`);
          }
        }
      }
    }
  }
});

Deno.test("invariante: opt_out y numero_ajeno son terminales (no hay respuesta ni acción)", () => {
  for (const s of ["opt_out", "numero_ajeno"] as const) {
    for (const i of INTENTS) {
      const d = decide(s, i, { packageSent: false, reconfirmSent: false });
      assertEquals(d, { to: s, actions: [] });
    }
  }
});

Deno.test("invariante: un tema sensible siempre pasa a una persona con alerta, desde cualquier etapa activa", () => {
  for (const s of STAGES.filter((x) => !["opt_out", "numero_ajeno", "ganado"].includes(x))) {
    const d = decide(s, "sensible", { packageSent: false, reconfirmSent: false });
    assertEquals(d.to, "humano");
    assert(d.actions.some((a) => a.kind === "alerta"));
    assert(!d.actions.some((a) => a.kind === "ia"), "el agente no atiende temas sensibles");
  }
});

Deno.test("con una persona en el chat, la máquina no hace que el agente responda", () => {
  for (const i of INTENTS) {
    const d = decide("humano", i, { packageSent: true, reconfirmSent: true });
    assert(!d.actions.some((a) => a.kind === "ia" || a.kind === "paquete"), `humano + ${i}`);
  }
});

Deno.test("contestador: reconfirmación con botones una sola vez, nunca paquete", () => {
  assertEquals(decide("apertura_enviada", "auto", { packageSent: false, reconfirmSent: false }).actions, [{ kind: "reconfirmacion" }]);
  assertEquals(decide("apertura_enviada", "auto", { packageSent: false, reconfirmSent: true }).actions, []);
  assertEquals(decide("reconfirmacion_enviada", "auto", { packageSent: false, reconfirmSent: true }).actions, []);
});

Deno.test("toda transición que produce el código está en la lista blanca", () => {
  for (const s of STAGES) {
    for (const i of INTENTS) {
      const d = decide(s, i, { packageSent: false, reconfirmSent: false });
      assert(isAllowed(s, d.to), `${s} -> ${d.to}`);
    }
  }
  assert(!isAllowed("opt_out", "apertura_enviada"), "a un opt-out nunca se le vuelve a abrir");
  assert(!isAllowed("nuevo", "paquete_enviado"), "no hay paquete sin pasar por interesado");
  assert(allowedTransitions().length > 30);
});

Deno.test("los envíos solo corresponden a su etapa", () => {
  assertEquals(afterSend("nuevo", "apertura"), "apertura_enviada");
  assertEquals(afterSend("opt_out", "apertura"), null);
  assertEquals(afterSend("conversacion", "seguimiento"), null, "si ya contestó, el seguimiento no sale");
  assertEquals(afterSend("interesado", "paquete"), "paquete_enviado");
});

Deno.test("seguimientos por fases: solo si la fase anterior se entregó y no hubo respuesta", () => {
  assertEquals(dueFollowUp("apertura_enviada", true, 3, false), "seguimiento");
  assertEquals(dueFollowUp("apertura_enviada", false, 10, false), null);
  assertEquals(dueFollowUp("apertura_enviada", true, 10, true), null);
  assertEquals(dueFollowUp("apertura_enviada", true, 2.9, false), null);
  assertEquals(dueFollowUp("seguimiento_enviado", true, 4, false), "cierre");
  assertEquals(dueFollowUp("paquete_enviado", true, 3, false), "cierre");
  assertEquals(dueFollowUp("cierre_enviado", true, 30, false), null, "después del cierre no se insiste");
});
