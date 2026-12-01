// Clasificador determinista de mensajes entrantes. Decide primero por el payload del botón; el texto libre solo
// cuenta como "sí" si es inequívoco. Ante la duda NO se asume interés: "duda" u "otro" (los atiende el agente, pero
// el paquete comercial nunca sale sin un sí explícito).
import type { InboundMessage } from "../ports/channel.ts";
import { fold, namesRelated } from "./text.ts";
import { PAYLOAD } from "./messages.ts";

export type Intent =
  | "si" // quiere ver la propuesta (botón o texto inequívoco)
  | "no" // opt-out: no se le vuelve a escribir nunca
  | "cerrar" // cierra el ciclo con un botón
  | "auto" // contestador automático del negocio
  | "ajeno" // el número es de otro negocio o equivocado
  | "sensible" // tema que siempre atiende una persona (legal, datos personales, queja formal)
  | "otro" // texto libre sin intención clara: lo atiende el agente
  | "duda" // texto con señales de interés pero no un sí limpio ("sí, ¿cuánto vale?")
  | "media" // audio, imagen, documento
  | "ignorar" // reacciones, eventos de sistema
  | "comprar" // botón "La quiero": pasa a un asesor
  | "pregunta"; // botón "Tengo una duda": la atiende el agente

export interface Classified {
  intent: Intent;
  detail?: string;
}

const BUTTON_TEXT: Record<string, Intent> = {
  "si, muestrame": "si",
  "quiero saber mas": "si",
  "no me interesa": "no",
  "no, gracias": "no",
  "si, cierralo": "cerrar",
  "la quiero": "comprar",
  "tengo una duda": "pregunta",
};

// Las raíces ("escrib", "molest") no llevan \b al final: "no me escriban" y "no molesten" también son baja.
const OPT_OUT =
  /\b(no me interesa|no estoy interesad|no nos interesa|no me escrib|no nos escrib|no (nos|me) vuelva|no escriba|no gracias\b|dejen de|no molest|b[oó]rr[ae]n?(me)?\b|elimin[ae]n? (mi|este) n[uú]mero|no quiero (que|recibir|mas|más))|^no\.?$|^stop$/;

const WRONG_NUMBER =
  /(n[uú]mero equivocado|se equivoc[oó] de n[uú]mero|no es (este|aqu[ií]) |este n[uú]mero (ya )?no es|no conozco ese negocio|ya no es de)/;

// Contestadores automáticos de WhatsApp Business: son el 60-70 % de las "respuestas" a una apertura en frío.
const AUTO =
  /(gracias por (comunicarte|comunicarse|escribir|escribirnos|contactar|contactarnos|tu mensaje|su mensaje)|bienvenid|en (breve|un momento|unos minutos|el menor tiempo)|pronto (te|le|nos)|nos pondremos en contacto|horario de atenci|(en )?qu[eé] (te|le) (podemos|puedo) (ayudar|servir|asesorar)|c[oó]mo (te|le) (podemos|puedo) ayudar|d[eé]j(a|e)nos (tu|su) mensaje|(te|le) responderemos|mensaje autom|respuesta autom|fuera (del|de) horario|no estamos disponibles|estamos ausentes|ser[aá] un gusto|nuestro cat[aá]logo|agradecemos (tu|su) (inter[eé]s|mensaje|contacto))/;

// Temas que el agente nunca atiende: los decide código, no el modelo.
const SENSIBLE =
  /\b(abogad|demand[ao]|denunci|superintendencia|sic\b|habeas data|datos personales|queja formal|amenaz|polic[ií]a|fiscal[ií]a|tutela)/;

const BIZ_NAME = [
  /bienvenid[oa]s?(?:\s*\([oa]\))?\s+a\s+([^\n.!,¡¿?]+)/i,
  /gracias por (?:comunicarte|comunicarse|escribir(?:nos)?|contactar(?:nos)?)\s+(?:con|a)\s+([^\n.!,¡¿?]+)/i,
  /(?:te|le) (?:saluda|atiende)\s+([^\n.!,¡¿?]+)/i,
];

const STRICT_YES = new Set([
  "si",
  "sii",
  "siii",
  "si claro",
  "claro",
  "claro que si",
  "dale",
  "si dale",
  "me interesa",
  "si me interesa",
  "muestreme",
  "muestrame",
  "si muestreme",
  "si muestrame",
  "cuenteme",
  "si cuenteme",
  "si por favor",
  "quiero ver",
  "si quiero",
  "quiero saber mas",
  "si quiero saber mas",
  "quiero mas informacion",
]);
const YES_WORDS = /\b(si|interesa|muestr|cuent|claro|dale|informacion|info)\b/;

const norm = (s: string) => fold(s).replace(/[^\p{L}\p{N}?\s]/gu, " ").replace(/\s+/g, " ").trim();

/** Nombre de negocio que aparece en un saludo automático, si lo hay. */
export function businessNameIn(text: string): string | null {
  for (const re of BIZ_NAME) {
    const m = text.match(re);
    if (m) {
      const name = m[1].replace(/[\p{Extended_Pictographic}\u{FE0F}]/gu, "").trim();
      if (name.length >= 3) return name;
    }
  }
  return null;
}

export interface ClassifyCtx {
  /** Nombres conocidos del prospecto. */
  names: string[];
  /** Segundos desde nuestro último mensaje: un texto largo que llega en segundos es un contestador. */
  secondsSinceOurLast?: number | null;
}

export function classify(m: InboundMessage, ctx: ClassifyCtx): Classified {
  if (m.type === "reaction" || m.type === "system") return { intent: "ignorar" };

  if (m.type === "button") {
    const byPayload: Record<string, Intent> = {
      [PAYLOAD.si]: "si",
      [PAYLOAD.no]: "no",
      [PAYLOAD.cerrar]: "cerrar",
      [PAYLOAD.comprar]: "comprar",
      [PAYLOAD.duda]: "pregunta",
    };
    const p = m.payload && byPayload[m.payload];
    if (p) return { intent: p, detail: "boton" };
    const known = BUTTON_TEXT[fold(m.text ?? "").trim()];
    return known ? { intent: known, detail: "boton_texto" } : { intent: "duda", detail: `boton_desconocido:${m.text ?? ""}` };
  }
  if (m.type !== "text") return { intent: "media", detail: m.type };

  const raw = m.text ?? "";
  const t = fold(raw).trim();
  const n = norm(raw);
  if (!n) return { intent: "ignorar" };

  if (WRONG_NUMBER.test(t)) return { intent: "ajeno", detail: "numero_equivocado" };

  const looksAuto = AUTO.test(t) || (ctx.secondsSinceOurLast != null && ctx.secondsSinceOurLast < 45 && raw.length > 80);
  if (looksAuto) {
    const other = businessNameIn(raw);
    if (other && !ctx.names.some((nm) => namesRelated(nm, other))) return { intent: "ajeno", detail: other };
    return { intent: "auto" };
  }

  if (OPT_OUT.test(t) || OPT_OUT.test(n)) return { intent: "no", detail: "texto" };
  if (SENSIBLE.test(t)) return { intent: "sensible", detail: "texto" };
  if (!n.includes("?") && STRICT_YES.has(n)) return { intent: "si", detail: "texto" };
  if (YES_WORDS.test(n)) return { intent: "duda", detail: "texto_con_si" };
  return { intent: "otro" };
}
