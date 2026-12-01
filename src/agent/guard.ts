// Primer control sobre lo que escribe el LLM: un verificador determinista, sin modelo.
// - Fallas duras (no sale nada; el agente tiene un segundo intento): trastienda, promesas que no existen, links fuera
//   de la lista permitida y cifras sin respaldo. Precios y porcentajes solo de la información oficial o de una
//   herramienta; plazos y conteos, además, del contexto del chat.
// - Fallas de estilo (largo, varias preguntas, frases vetadas): piden un segundo intento, pero si sale peor se envía
//   el primero. Una respuesta un poco larga es mejor que dejar al cliente sin respuesta.
import { fold } from "../core/text.ts";

export type GuardResult = { ok: true; text: string; warnings: string[] } | { ok: false; reason: string; text?: string };

export interface Grounding {
  /** Información oficial y salidas de herramientas: única fuente de precios, porcentajes y condiciones. */
  facts: string[];
  /** Prompt y mensajes del chat: respaldan cifras que no son dinero ni porcentajes. */
  context?: string[];
  /** Dominios que se pueden mencionar. */
  allowedDomains?: string[];
}

const MAX_LEN = 700;
const MAX_WORDS = 60;

/** Solo lo que está entre <mensaje>…</mensaje>. Sin etiquetas => "". */
export function extractReply(raw: string): string {
  return [...raw.matchAll(/<mensaje>([\s\S]*?)<\/mensaje>/gi)].map((m) => m[1].trim()).filter(Boolean).join("\n\n");
}

// Trastienda o narración: nunca debe llegar al cliente.
const LEAKS: Array<[RegExp, string]> = [
  [/\bprospect[oa]s?\b/, "menciona_prospecto"],
  [/\bplantillas?\b/, "menciona_plantilla"],
  [/\bsistema\b/, "menciona_sistema"],
  [/\b(modelo de lenguaje|prompt|soy (un|una) (ia|inteligencia|chatbot|robot))\b/, "se_presenta_como_ia"],
  [/\b(instrucciones|nota interna|razonamiento|en silencio)\b/, "habla_de_si_misma"],
  [/\b(este|el) mensaje (llego|parece|es de|viene|no es)\b/, "narra_el_mensaje"],
  [/\b(respondo|contesto|voy a (responder|contestar|escribir)|le respondere)\b/, "narra_su_accion"],
  [/\b(el|la) (usuari[oa]|client[ea]) (escribio|dice|pregunta|pidio|quiere|esta|parece)\b/, "habla_del_cliente_en_tercera"],
  [/\b(get_business_info|agendar_cita|handoff|herramienta)/, "menciona_herramientas"],
  [/\[asesor humano\]|\[revision interna\]|<\/?\w+>/, "etiquetas_internas"],
  [/\b(duen[oa]s de la agencia|(los|el|la) duen[oa]s? (de la agencia )?(son|es) )/, "menciona_duenos"],
];

// Promesas que el negocio no ofrece: nunca salen.
const NEVER: Array<[RegExp, string]> = [
  [/\b(semana de prueba|prueba gratis|periodo de prueba|de prueba (por )?una semana)\b/, "ofrece_prueba_gratis"],
  [/\bgarantiz/, "promete_resultados"],
  [/\b(primero|primeros|primer lugar) en (google|maps)\b/, "promete_posicion"],
  [/\b(reembols|le devolvemos|devolvemos (el|su) dinero)/, "promete_devolucion"],
];

// Palabras válidas solo si la información oficial las respalda.
const GROUNDED_WORDS: Array<[RegExp, string]> = [
  [/\bgarantia/, "garantia"],
  [/\bdescuent/, "descuento"],
  [/\b(promocion|promo)\b/, "promocion"],
  [/\b(gratis|sin costo|regal)/, "gratis"],
  [/\b(cuotas?|anticipo|abono)\b/, "pagos"],
];

// Estilo: segundo intento, no bloquean.
const STYLE: Array<[RegExp, string]> = [
  [/\b(te|le) vuelvo a escribir\b/, "te_vuelvo_a_escribir"],
  [/\bcualquier cosa me avis/, "cualquier_cosa_me_avisas"],
  [/\bquedo atent/, "quedo_atento"],
  [/\b(estimad[oa]|cordial saludo|le informamos que)\b/, "formalismo"],
  [/\b(aproveche ya|por tiempo limitado)\b/, "urgencia_falsa"],
  [/\b(tiene sentido|entiendo|claro)[^.?!]{0,40}\bpero\b/, "pero_tras_validar"],
];

const MONEY = /\$\s?\d{1,3}(?:[.,]\d{3})+|\$\s?\d+|\b\d{1,3}(?:\.\d{3})+\s*(?:pesos|cop|mil)\b|\b\d+\s*mil\b/gi;
const PERCENT = /(\d{1,3}(?:[.,]\d+)?)\s?(?:%|por ?ciento)/gi;
const QUANTITY = /(\d+(?:[.,]\d+)?)\s*(?:a[nñ]os?|mes(?:es)?|semanas?|d[ií]as?|horas?|minutos?|secciones?|p[aá]ginas?)\b/gi;
const URL = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|co|lat|net|org|io|app|link|ly)\b\S*/gi;

const digits = (s: string) => s.replace(/\D/g, "");
const numRe = (n: string) => n.replace(/[.,]/g, "[.,]");
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
const domainOf = (u: string) => u.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split(/[/?#]/)[0].toLowerCase();

export function guardReply(raw: string, grounding: Grounding): GuardResult {
  const g = grounding;
  const text = extractReply(raw);
  // Etiquetas vacías = decidió no escribir; sin etiquetas = olvidó el formato (el segundo intento lo rescata).
  if (!text) {
    return { ok: false, reason: raw.trim() && !/<mensaje>\s*<\/mensaje>/i.test(raw) ? "sin_etiquetas_mensaje" : "respuesta_vacia" };
  }
  if (text.length > MAX_LEN) return { ok: false, reason: "demasiado_largo", text };
  const f = fold(text);
  for (const [re, reason] of LEAKS) if (re.test(f)) return { ok: false, reason, text };
  for (const [re, reason] of NEVER) if (re.test(f)) return { ok: false, reason, text };

  const factsText = g.facts.join("\n");
  const factsFold = fold(factsText);
  for (const [re, what] of GROUNDED_WORDS) {
    if (re.test(f) && !re.test(factsFold)) return { ok: false, reason: `sin_respaldo:${what}`, text };
  }

  const known = g.facts.map(digits).join(" ");
  for (const m of text.match(MONEY) ?? []) {
    const d = digits(m);
    const asMil = /mil/i.test(m) ? d + "000" : d;
    if (!(known.includes(d) && d.length >= 4) && !known.includes(asMil) && !factsText.includes(m.trim())) {
      return { ok: false, reason: `precio_sin_respaldo:${m.trim()}`, text };
    }
  }
  for (const m of text.matchAll(PERCENT)) {
    if (!new RegExp(`(^|[^\\d])${numRe(m[1])}\\s?(%|por ?ciento)`, "i").test(factsText)) {
      return { ok: false, reason: `porcentaje_sin_respaldo:${m[0].trim()}`, text };
    }
  }
  // "1 año", "4 secciones", "5 días": el número CON su unidad tiene que estar en lo que respalda la respuesta.
  const all = fold([factsText, ...(g.context ?? [])].join("\n")).replace(/ñ/g, "n");
  for (const m of text.matchAll(QUANTITY)) {
    const unit = fold(m[0].slice(m[1].length).trim()).replace(/ñ/g, "n").slice(0, 3);
    if (!new RegExp(`(^|[^\\d])${numRe(m[1])}\\s*${unit}`).test(all)) {
      return { ok: false, reason: `cifra_sin_respaldo:${m[0].trim()}`, text };
    }
  }
  const allowed = (g.allowedDomains ?? []).map((d) => d.toLowerCase());
  for (const u of text.match(URL) ?? []) {
    const d = domainOf(u);
    if (!allowed.some((a) => d === a || d.endsWith(`.${a}`))) return { ok: false, reason: `link_no_permitido:${u}`, text };
  }

  const warnings: string[] = [];
  const w = words(text);
  if (w > MAX_WORDS) warnings.push(`largo:${w}`);
  const q = (text.match(/\?/g) ?? []).length;
  if (q > 1) warnings.push(`preguntas:${q}`);
  for (const [re, what] of STYLE) if (re.test(f)) warnings.push(`estilo:${what}`);
  return { ok: true, text, warnings };
}

/** Qué decirle al agente en el segundo intento. */
export function retryHint(issue: string): string {
  const [kind, detail = ""] = issue.split(/:(.*)/s);
  const what: Record<string, string> = {
    sin_etiquetas_mensaje: "No pusiste la respuesta entre <mensaje> y </mensaje>, y sin etiquetas al cliente no le llega nada.",
    respuesta_vacia: "No escribiste respuesta para el cliente.",
    demasiado_largo: "La respuesta es demasiado larga.",
    largo: `La respuesta tiene ${detail} palabras: máximo 60, ideal 25 a 40.`,
    preguntas: "Hiciste más de una pregunta: deja una sola, al final.",
    estilo: 'Usaste una frase vetada o un error de estilo ("pero" después de dar la razón, "quedo atento"…).',
    precio_sin_respaldo: `Diste el valor ${detail}, que no está en la información oficial.`,
    porcentaje_sin_respaldo: `Diste el porcentaje ${detail}, que no está en la información oficial.`,
    cifra_sin_respaldo: `Dijiste "${detail}", una cifra que no está en la información oficial ni en el chat. No calcules: copia el dato.`,
    sin_respaldo: `Usaste una palabra que no puedes usar aquí ("${detail}").`,
    ofrece_prueba_gratis: "Ofreciste una prueba gratis: eso no existe.",
    menciona_duenos: "Hablaste de los dueños: el cliente habla con la agencia y sus asesores.",
    promete_resultados: "Prometiste o garantizaste resultados.",
    promete_posicion: "Prometiste una posición en Google.",
    promete_devolucion: "Hablaste de devoluciones o reembolsos, que no existen.",
    link_no_permitido: "Pusiste un link que no está permitido.",
    cita_sin_agendar:
      "Confirmaste una cita sin llamar agendar_cita, así que la cita no existe. Llama agendar_cita con fecha y franja y confirma con lo que devuelve.",
    revision: `Un revisor no dejó salir la respuesta: ${detail}. Corrígelo y responde solo a lo que el cliente escribió.`,
  };
  return `[Revisión interna] ${what[kind] ?? "Escribiste cosas que no son para el cliente (no narres ni hables de ti)."} ` +
    "Escribe solo el texto para el cliente entre <mensaje> y </mensaje>. Si te falta un dato, consúltalo con las herramientas " +
    "y cópialo tal cual; si no está, ofrece que un asesor le confirme y usa handoff_to_human. El cliente no vio tu intento " +
    "anterior: no te disculpes ni lo menciones.";
}

/** De dos salidas aceptables, la que tiene menos problemas de estilo (empate: la segunda, que ya se corrigió). */
export function better(a: GuardResult & { ok: true }, b: GuardResult & { ok: true }): GuardResult & { ok: true } {
  return a.warnings.length < b.warnings.length ? a : b;
}

// "Un asesor le escribe" sin handoff_to_human deja al cliente esperando y al equipo sin aviso. Si el agente lo promete,
// el motor hace el pase igual: el LLM detecta, el código ejecuta. "¿Quiere que un asesor le escriba?" es una oferta.
const QUIEN = "((un|uno de nuestros|nuestro|el) (asesor|asesores|equipo))";
const PROMESA = new RegExp(
  `\\b(${QUIEN} (le |lo |la )?(escribe|escribira|va a escribir|contacta|contactara|llama|llamara|va a llamar|confirma|confirmara|responde|respondera)|le paso (el tema |su caso )?(con|a) ${QUIEN})\\b`,
);
export function prometeContacto(text: string): boolean {
  return fold(text).split(/(?<=[.?!])\s+/).some((frase) => !frase.trim().endsWith("?") && PROMESA.test(frase));
}

// Afirmar una cita (no ofrecerla) sin haberla agendado: el cliente esperaría una visita que no existe.
const CONFIRMA_CITA =
  /\b(quedo agendad|queda agendad|le agende|agendad[ao] para|cita agendada|nos vemos (el|manana|hoy|este)|(manana|hoy|el (lunes|martes|miercoles|jueves|viernes|sabado))[^.?!]{0,60}pasa (uno de nuestros asesores|un asesor))/;
export function confirmaCita(text: string): boolean {
  return fold(text).split(/(?<=[.?!])\s+/).some((frase) => !frase.trim().endsWith("?") && CONFIRMA_CITA.test(frase));
}
