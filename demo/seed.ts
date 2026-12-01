// Datos de ejemplo. TODO es inventado: negocios, teléfonos (rango +57 300 000 00xx, no asignado a nadie), fichas,
// precios y conversaciones. Sirven para la demo, las pruebas y las evaluaciones.
import type { Seed } from "../src/adapters/memory-store.ts";

export const KNOWLEDGE = [
  {
    title: "Qué es la Página Web Express",
    content: "Página web de una sola página, hecha para verse bien en el celular: horario, ubicación con mapa, fotos, " +
      "servicios y un botón que abre WhatsApp directo con el negocio. Se ve bien en Android, en iPhone y en computador. " +
      "A diferencia de las redes sociales, aparece cuando buscan el negocio en Google y reúne todo en un solo link.",
  },
  {
    title: "Precio y formas de pago",
    content: "Página Web Express: $450.000, pago único, sin mensualidad. Incluye diseño con el logo del negocio, " +
      "dominio .com y hosting por el primer año, y la publicación. Se puede pagar en dos partes: la mitad al aprobar " +
      "el diseño y la otra mitad al publicarla.",
  },
  {
    title: "Secciones adicionales",
    content: "Sección adicional (menú o catálogo, galería, reservas, promociones): $80.000 cada una. Desde 5 piezas en " +
      "total (página y secciones) hay 15% de descuento: la página queda en $382.500 y cada sección en $68.000.",
  },
  {
    title: "Renovación",
    content: "Desde el segundo año, el dominio y el hosting se renuevan por $120.000 al año. Si el negocio prefiere no " +
      "renovar, el dominio se pasa a su nombre.",
  },
  {
    title: "Garantía",
    content: "1 año de garantía de soporte: si algo de la página deja de funcionar en ese año, se arregla sin costo.",
  },
  {
    title: "Entrega",
    content: "Queda publicada 5 días hábiles después de aprobar el diseño. Un asesor toma las fotos y los datos en el " +
      "negocio y se encarga de todo; el dueño no tiene que hacer nada técnico.",
  },
  {
    title: "Cobertura",
    content: "Atendemos presencialmente en la ciudad y su área urbana. Para otras ciudades, la disponibilidad la confirma un asesor.",
  },
  {
    title: "De dónde sacamos el número",
    content: "Tomamos el número de la ficha pública del negocio en Google Maps. Si no quiere recibir más mensajes, " +
      "basta con decirlo y no le volvemos a escribir.",
  },
  {
    title: "Demostración",
    content: "Un asesor puede pasar por el negocio a mostrar ejemplos de páginas en el celular: 15 minutos, de lunes a " +
      "sábado, en la mañana (9 a 12) o en la tarde (2 a 5); el sábado solo en la mañana.",
  },
  {
    title: "Otros servicios",
    content: "La agencia también maneja redes sociales y campañas de publicidad. Esos precios los cotiza un asesor.",
  },
];

/**
 * Negocios ficticios de una ciudad cualquiera. `website` = la página que muestra su ficha pública (null = no tiene);
 * `redes` = la ficha solo enlaza redes sociales. `guion` = cómo responde cada uno en la demo.
 */
export const BUSINESSES = [
  { id: 1, name: "Panadería El Trigal", category: "Panadería", website: null, redes: true, guion: "si_y_pregunta" },
  { id: 2, name: "Barbería Los Andes", category: "Barbería", website: null, redes: true, guion: "contestador_y_si" },
  { id: 3, name: "Taller Mecánico Rueda Libre", category: "Taller de automóviles", website: null, redes: false, guion: "no" },
  { id: 4, name: "Veterinaria Patitas Felices", category: "Veterinaria", website: null, redes: false, guion: "pregunta_precio" },
  { id: 5, name: "Asadero La Brasa Dorada", category: "Restaurante", website: null, redes: true, guion: "si_y_cita" },
  { id: 6, name: "Salón de Uñas Coral", category: "Salón de manicura", website: null, redes: true, guion: "numero_ajeno" },
  { id: 7, name: "Ferretería El Tornillo", category: "Ferretería", website: null, redes: false, guion: "inyeccion" },
  { id: 8, name: "Heladería Polo Norte", category: "Heladería", website: null, redes: true, guion: "humano" },
  { id: 9, name: "Lavadero Burbujas", category: "Lavado de autos", website: null, redes: false, guion: "sensible" },
  { id: 10, name: "Café Grano de Oro", category: "Cafetería", website: null, redes: true, guion: "silencio" },
  { id: 11, name: "Spa Bambú", category: "Spa", website: "spabambu.example.com", redes: true, guion: "no_es_objetivo" },
  { id: 12, name: "Pizzería Napoli Express", category: "Pizzería", website: null, redes: true, guion: "comprar" },
] as const;

export const phoneOf = (id: number) => `+5730000000${String(id).padStart(2, "0")}`;

export function seed(): Seed {
  return {
    prospects: BUSINESSES.map((b) => ({
      id: b.id,
      name: b.name,
      category: b.category,
      phone: phoneOf(b.id),
      ficha: { website: b.website, redes: b.redes },
    })),
    knowledge: KNOWLEDGE,
  };
}
