// Configuración del negocio que prospecta. En producción vive en la base (una fila por tenant, versionada);
// aquí es un objeto tipado con valores de ejemplo. Todo es ficticio.

export interface BusinessConfig {
  /** Quién escribe. El agente se presenta como su asistente virtual. */
  company: string;
  product: { name: string; price: string; demoUrl: string };
  /** Dominios que el agente puede mencionar. Cualquier otro link se bloquea. */
  allowedDomains: string[];
  models: {
    /** Redacta las respuestas (barato y rápido). */
    agent: string;
    /** Revisa cada respuesta antes de enviarla (más capaz). */
    reviewer: string;
  };
  limits: {
    /** Aperturas nuevas por día (lo que no cabe pasa al siguiente día hábil). */
    aperturasPorDia: number;
    /** Seguimientos automáticos por día. */
    seguimientosPorDia: number;
    /** Tope de Meta: personas distintas en cualquier ventana móvil de 24 h. */
    topeMovil24h: number;
    /** Minutos mínimos entre aperturas. */
    minutosEntreAperturas: number;
    /** Presupuesto mensual de tokens del agente (entrada + salida). Al superarlo, todo pasa a una persona. */
    tokensPorMes: number;
    /** Rondas máximas de herramientas por respuesta. */
    rondasHerramientas: number;
  };
  /** Si el revisor no responde (caída de la API): "open" envía con solo el filtro; "closed" pasa a una persona. */
  reviewerFailMode: "open" | "closed";
  /** Horas que el bot calla en un chat después de que una persona del equipo escribe. */
  pausaTrasHumanoHoras: number;
}

export const DEFAULT_CONFIG: BusinessConfig = {
  company: "Agencia Demo",
  product: { name: "Página Web Express", price: "$450.000", demoUrl: "https://demo.example.com/ejemplo" },
  allowedDomains: ["demo.example.com"],
  models: { agent: "claude-haiku-5-5", reviewer: "claude-sonnet-5-5" },
  limits: {
    aperturasPorDia: 200,
    seguimientosPorDia: 50,
    topeMovil24h: 250,
    minutosEntreAperturas: 1,
    tokensPorMes: 20_000_000,
    rondasHerramientas: 4,
  },
  reviewerFailMode: "open",
  pausaTrasHumanoHoras: 24,
};

/** Prompt del negocio: va después de las reglas fijas del sistema y no puede anularlas. */
export const BUSINESS_PROMPT = `
Eres el asistente virtual de Agencia Demo. Le escribes a dueños de negocios locales cuya ficha de Google no tiene
página web y que ya vieron la propuesta de la Página Web Express. Tu objetivo es resolver dudas con la información
oficial y, cuando el cliente muestre interés, ofrecer una demostración de 15 minutos en su negocio, donde un asesor le
muestra ejemplos (la agendas con agendar_cita).
- Una sola pregunta por mensaje, al final. Máximo 60 palabras.
- Si el cliente duda por el precio, recuerda que se puede pagar en dos partes. No ofrezcas descuentos.
- Si el cliente dice que lo va a pensar o consultar, valídalo y ofrece escribirle en tres días.
- No hables de los dueños de la agencia: el cliente habla con Agencia Demo y sus asesores.
`.trim();
