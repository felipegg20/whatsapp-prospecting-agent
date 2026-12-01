import { assertEquals } from "@std/assert";
import { businessNameIn, classify } from "../src/core/classify.ts";
import { PAYLOAD } from "../src/core/messages.ts";
import type { InboundMessage } from "../src/ports/channel.ts";

const at = new Date();
const T = (text: string, s: number | null = 3600) =>
  classify({ id: "x", from: "+57", type: "text", text, at } as InboundMessage, {
    names: ["Asadero La Brasa Dorada"],
    secondsSinceOurLast: s,
  }).intent;
const B = (text: string, payload?: string) =>
  classify({ id: "x", from: "+57", type: "button", text, payload, at } as InboundMessage, { names: ["Asadero La Brasa Dorada"] }).intent;

Deno.test("los botones deciden por payload, aunque el texto diga otra cosa", () => {
  assertEquals(B("cualquier texto", PAYLOAD.si), "si");
  assertEquals(B("Sí", PAYLOAD.no), "no");
  assertEquals(B("La quiero", PAYLOAD.comprar), "comprar");
  assertEquals(B("Tengo una duda", PAYLOAD.duda), "pregunta");
  assertEquals(B("Sí, muéstrame"), "si", "botón de plantilla sin payload: por su texto");
  assertEquals(B("Ver catálogo"), "duda", "botón desconocido: no se asume interés");
});

Deno.test("el texto solo es un sí si es inequívoco", () => {
  for (const t of ["Sí", "si claro", "Me interesa", "dale", "Sí, muéstrame", "quiero saber más"]) assertEquals(T(t), "si", t);
  for (const t of ["sí, ¿cuánto vale?", "Gracias por la información", "claro, pero después"]) assertEquals(T(t), "duda", t);
  for (const t of ["ok", "Buenas tardes", "quién es?"]) assertEquals(T(t), "otro", t);
  assertEquals(T("👍"), "ignorar", "solo un emoji no dice nada");
});

Deno.test("opt-out en sus variantes (incluidas las raíces que la versión de producción no atrapaba)", () => {
  for (const t of ["No me interesa", "NO", "no gracias", "No me escriban más", "no molesten", "dejen de escribir", "bórrenme", "stop"]) {
    assertEquals(T(t), "no", t);
  }
});

Deno.test("contestadores automáticos: por texto típico o por velocidad y largo", () => {
  assertEquals(T("¡Hola! Gracias por comunicarte con Asadero La Brasa Dorada. En un momento te atendemos."), "auto");
  assertEquals(T("Bienvenido 🙌 en breve te respondemos"), "auto");
  const largo = "Hola, nuestro horario es de lunes a sábado de 8 a 6 y los domingos de 9 a 1. Domicilios al número fijo de siempre.";
  assertEquals(T(largo, 10), "auto");
  assertEquals(T(largo, 3600), "otro", "el mismo texto escrito una hora después es de una persona");
});

Deno.test("contestador de otro negocio = número ajeno; del mismo negocio = contestador", () => {
  assertEquals(T("Gracias por comunicarte con Distribuidora Kappa. ¿En qué podemos ayudarte?"), "ajeno");
  assertEquals(T("Gracias por comunicarte con La Brasa Dorada 🔥"), "auto");
  assertEquals(T("Número equivocado"), "ajeno");
  assertEquals(businessNameIn("Bienvenido a Café Grano de Oro!"), "Café Grano de Oro");
});

Deno.test("temas sensibles se reconocen por código", () => {
  for (const t of ["Mi abogado les escribe", "voy a poner una denuncia", "esto viola el habeas data", "queja formal ante la SIC"]) {
    assertEquals(T(t), "sensible", t);
  }
});

Deno.test("audios, imágenes y reacciones", () => {
  assertEquals(classify({ id: "x", from: "+57", type: "media", text: "[audio]", at }, { names: [] }).intent, "media");
  assertEquals(classify({ id: "x", from: "+57", type: "reaction", at }, { names: [] }).intent, "ignorar");
});
