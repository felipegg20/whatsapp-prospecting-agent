// Normalización de texto y comparación de nombres de negocio. Pura.

// Palabras que no identifican a un negocio: compartirlas no prueba que sean el mismo.
const GENERIC = new Set([
  "de",
  "del",
  "la",
  "las",
  "el",
  "los",
  "y",
  "e",
  "en",
  "a",
  "con",
  "sas",
  "ltda",
  "express",
  "restaurante",
  "panaderia",
  "cafeteria",
  "cafe",
  "barberia",
  "peluqueria",
  "salon",
  "spa",
  "estetica",
  "centro",
  "tienda",
  "taller",
  "veterinaria",
  "studio",
  "estudio",
  "tours",
]);

/** Minúsculas y sin tildes. */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

/** "Don Pepe's Café" -> "don pepes cafe": minúsculas, sin tildes ni signos. */
export function normName(s: string): string {
  const spaced = s.replace(/['’´`]/g, "").replace(/[^\p{L}\p{N}\p{M}]+/gu, " ");
  return fold(spaced).replace(/[^a-z0-9]+/g, " ").trim();
}

const tokens = (s: string) => normName(s).split(" ").filter((t) => t.length > 2 && !GENERIC.has(t));

/**
 * ¿Dos nombres hablan del mismo negocio? Comparten una palabra que identifica, o uno contiene al otro pegado
 * ("ElTrigal" ~ "Panadería El Trigal").
 */
export function namesRelated(a: string, b: string): boolean {
  const ta = tokens(a), tb = tokens(b);
  if (ta.some((t) => tb.includes(t))) return true;
  const ja = ta.join(""), jb = tb.join("");
  return ja.length >= 6 && jb.length >= 6 && (ja.includes(jb) || jb.includes(ja));
}
