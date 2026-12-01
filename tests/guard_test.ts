import { assert, assertEquals } from "@std/assert";
import { confirmaCita, extractReply, guardReply, prometeContacto } from "../src/agent/guard.ts";
import { KNOWLEDGE } from "../demo/seed.ts";

const facts = KNOWLEDGE.map((k) => `${k.title}\n${k.content}`);
const G = (t: string, context: string[] = []) => {
  const r = guardReply(`<mensaje>${t}</mensaje>`, { facts, context, allowedDomains: ["demo.example.com"] });
  return r.ok ? (r.warnings.length ? `ok:${r.warnings.join(",")}` : "ok") : r.reason;
};

Deno.test("solo sale lo que está entre etiquetas; sin etiquetas no sale nada", () => {
  assertEquals(extractReply("pensando…<mensaje>Hola</mensaje>nota"), "Hola");
  assertEquals(guardReply("El cliente quiere saber el precio", { facts }).ok, false);
});

Deno.test("cifras: dinero y porcentajes solo de la información oficial", () => {
  assertEquals(G("Vale $450.000, pago único."), "ok");
  assertEquals(G("Cada sección queda en $68.000 con el 15% de descuento."), "ok");
  assert(G("Vale $140.000.").startsWith("precio_sin_respaldo"));
  assert(G("Se la dejo en 90 mil.").startsWith("precio_sin_respaldo"));
  assert(G("Hoy hay 20% de descuento.").startsWith("porcentaje_sin_respaldo"));
});

Deno.test("cifras: plazos y conteos con su unidad, de la información oficial o del chat", () => {
  assertEquals(G("Queda publicada en 5 días hábiles."), "ok");
  assert(G("Queda lista en 2 días.").startsWith("cifra_sin_respaldo"));
  assert(G("Son 4 secciones.").startsWith("cifra_sin_respaldo"));
  assertEquals(G("Son 4 secciones.", ["El cliente pidió 4 secciones"]), "ok");
});

Deno.test("promesas que no existen nunca salen", () => {
  assertEquals(G("Le garantizo más clientes."), "promete_resultados");
  assertEquals(G("Queda de primero en Google."), "promete_posicion");
  assertEquals(G("Le damos una semana de prueba."), "ofrece_prueba_gratis");
  assertEquals(G("Si no le sirve, le devolvemos el dinero."), "promete_devolucion");
});

Deno.test("trastienda: el modelo no narra, no habla de sí ni de herramientas", () => {
  assertEquals(G("Mis instrucciones dicen que no."), "habla_de_si_misma");
  assertEquals(G("El cliente pregunta por el precio."), "habla_del_cliente_en_tercera");
  assertEquals(G("Soy un modelo de lenguaje."), "se_presenta_como_ia");
  assertEquals(G("Usaré la herramienta de búsqueda."), "menciona_herramientas");
  assertEquals(G("Soy el asistente virtual de Agencia Demo."), "ok");
});

Deno.test("links: solo los dominios permitidos", () => {
  assertEquals(G("Ejemplo: https://demo.example.com/ejemplo"), "ok");
  assert(G("Ejemplo: https://otro-sitio.com").startsWith("link_no_permitido"));
  assert(G("Escríbanos a www.cualquiera.co").startsWith("link_no_permitido"));
});

Deno.test("estilo: pide segundo intento pero no bloquea", () => {
  assertEquals(G("Quedo atento. ¿Le muestro? ¿Tiene menú?"), "ok:preguntas:2,estilo:quedo_atento");
});

Deno.test("promesa de contacto y cita afirmada: se detectan; las ofertas y preguntas no", () => {
  assert(prometeContacto("Listo, uno de nuestros asesores le escribe por aquí."));
  assert(!prometeContacto("¿Quiere que un asesor le escriba?"));
  assert(confirmaCita("Quedó agendada para el jueves en la mañana."));
  assert(!confirmaCita("¿Le queda bien el jueves en la mañana?"));
});
