// Mensajes críticos renderizados por código: apertura, propuesta, seguimientos y respuestas fijas.
// Ningún texto de este archivo pasa por el LLM: los precios y datos salen de la configuración y de la ficha pública.
import type { BusinessConfig } from "../config.ts";
import { saludo } from "./legal.ts";

/** Payloads de botones: el clasificador decide por estos, no por el texto. */
export const PAYLOAD = {
  si: "op:si",
  no: "op:no",
  cerrar: "op:cerrar",
  comprar: "op:comprar",
  duda: "op:duda",
} as const;

export const HEADER_MAX = 60;
export const BUTTON_MAX = 20;

export interface Button {
  id: string;
  title: string;
}

/**
 * Mensaje saliente, independiente del proveedor. `template` = plantilla aprobada por Meta (obligatoria para iniciar
 * una conversación o escribir fuera de la ventana de 24 h); `text` y `buttons` solo dentro de la ventana.
 */
export type Item =
  | { type: "template"; name: string; header?: string; body: string; vars: string[]; buttons?: Button[] }
  | { type: "text"; body: string }
  | { type: "buttons"; body: string; buttons: Button[] };

/** Ficha pública de Google del negocio prospectado: la página web que muestra (si tiene) y si solo enlaza redes. */
export interface Ficha {
  website: string | null;
  redes: boolean;
}

/** ¿Es prospecto? Su ficha no muestra página web: ahí el producto tiene sentido. */
export function isTarget(f: Ficha): boolean {
  return f.website === null;
}

/** "sin página web, solo redes" para el encabezado. */
export function shortDato(f: Ficha): string {
  if (f.website !== null) return "con página web";
  return f.redes ? "sin página web, solo redes" : "sin página web";
}

/** "Panadería El Trigal no tiene página web en su ficha de Google; solo enlaza sus redes sociales". */
export function datoFrase(name: string, f: Ficha): string {
  if (f.website !== null) return `${name} ya tiene página web (${f.website})`;
  if (f.redes) return `${name} no tiene página web en su ficha de Google; solo enlaza sus redes sociales`;
  return `${name} no tiene página web ni redes en su ficha de Google`;
}

export function headerText(name: string, f: Ficha): string {
  return `${name}: ${shortDato(f)}`;
}

const SI_NO: Button[] = [{ id: PAYLOAD.si, title: "Sí, muéstrame" }, { id: PAYLOAD.no, title: "No me interesa" }];

/**
 * Apertura (plantilla aprobada por Meta). Dos variantes para el A/B:
 * A = el dato de Google en el encabezado; B = sin encabezado, pregunta primero por el encargado.
 */
export function apertura(name: string, f: Ficha, now = new Date(), arm = "A"): Item {
  // Un nombre largo no cabe en el encabezado de 60 caracteres: esa apertura sale con la variante sin encabezado.
  if (arm === "B" || headerText(name, f).length > HEADER_MAX) {
    const body = `Hola, ${saludo(now)}. ¿Hablo con el encargado de *${name}*? Vi su ficha en Google: ${shortDato(f)}. ` +
      "Hacemos páginas web sencillas para negocios como el suyo, con horario, ubicación y un botón de WhatsApp. " +
      "¿Le muestro un ejemplo en 1 minuto?";
    return { type: "template", name: "apertura_b_v1", body, vars: [name, shortDato(f)], buttons: SI_NO };
  }
  const body = `Hola, ${saludo(now)}. Quien los busca en Google y no encuentra página web suele irse con el que sí tiene. ` +
    "Hacemos páginas web sencillas para negocios como el suyo, listas en pocos días y sin mensualidad. " +
    "¿Le muestro un ejemplo en 1 minuto?";
  return { type: "template", name: "apertura_a_v1", header: headerText(name, f), body, vars: [], buttons: SI_NO };
}

export function reconfirmacion(name: string): Item {
  return {
    type: "buttons",
    body: `Gracias por la respuesta. Para no molestar: ¿quiere ver cómo quedaría la página web de *${name}*?`,
    buttons: SI_NO,
  };
}

export function paquete(name: string, f: Ficha, cfg: BusinessConfig): Item[] {
  return [
    {
      type: "text",
      body: `${datoFrase(name, f)}. Muchos clientes buscan en Google antes de ir y, si no encuentran horario ni contacto, ` +
        "llaman al siguiente.",
    },
    {
      type: "text",
      body: `Con la *${cfg.product.name}* su negocio tiene una página con horario, ubicación, fotos y un botón que abre ` +
        `WhatsApp directo. Vale *${cfg.product.price}*, pago único, con diseño, dominio y hosting el primer año. ` +
        `Ejemplo: ${cfg.product.demoUrl}`,
    },
    {
      type: "buttons",
      body: "¿Qué le parece?",
      buttons: [{ id: PAYLOAD.comprar, title: "La quiero" }, { id: PAYLOAD.duda, title: "Tengo una duda" }, {
        id: PAYLOAD.no,
        title: "No me interesa",
      }],
    },
  ];
}

export function seguimiento(name: string): Item {
  return {
    type: "template",
    name: "seguimiento_d3",
    body: `Hola de nuevo. Le escribí hace unos días por la página web de *${name}*. ¿Le muestro un ejemplo?`,
    vars: [name],
    buttons: SI_NO,
  };
}

export function cierre(name: string): Item {
  return {
    type: "template",
    name: "cierre_d7",
    body: `Último mensaje sobre la página web de *${name}*, no le escribo más. ¿Quiere saber más o lo dejamos aquí?`,
    vars: [name],
    buttons: [{ id: PAYLOAD.si, title: "Quiero saber más" }, { id: PAYLOAD.cerrar, title: "Sí, ciérralo" }],
  };
}

export const FIXED = {
  despedidaNo: "Entendido, no le volvemos a escribir. Que le vaya muy bien.",
  despedida: "Listo, quedamos así. Si más adelante lo necesita, aquí estamos.",
  compra: "¡Excelente! Uno de nuestros asesores le escribe por aquí para el diseño y el pago.",
  pregunta: "Claro, con gusto. Cuénteme, ¿qué duda tiene?",
  /** El agente no pudo dar una respuesta que pase los controles: mensaje fijo y pase a una persona. */
  fallback: "Déjeme confirmarlo con un asesor y le respondo por aquí.",
} as const;

/** Texto plano de un item, tal como lo ve el cliente (historial, panel y evaluaciones). */
export function preview(it: Item): string {
  const btns = "buttons" in it && it.buttons?.length ? `\n[${it.buttons.map((b) => b.title).join("] [")}]` : "";
  const header = it.type === "template" && it.header ? `*${it.header}*\n` : "";
  return `${header}${it.body}${btns}`;
}

/** Límites de Meta: encabezado ≤ 60, botón ≤ 20 caracteres, máximo 3 botones. */
export function checkLimits(it: Item): string[] {
  const out: string[] = [];
  if (it.type === "template" && it.header && it.header.length > HEADER_MAX) out.push("encabezado_largo");
  const buttons = "buttons" in it ? it.buttons ?? [] : [];
  if (buttons.length > 3) out.push("demasiados_botones");
  for (const b of buttons) if (b.title.length > BUTTON_MAX) out.push(`boton_largo:${b.title}`);
  return out;
}
