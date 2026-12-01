# Reporte de evaluaciones

- Fecha: 2026-12-01 16:48 UTC
- Modo: réplica (respuestas de referencia, sin red; el revisor se simula aprobando)

| Suite | Casos | Aprobados | Tasa | Limitaciones conocidas |
|---|---:|---:|---:|---:|
| flujo | 31 | 31 | 100.0 % | 0 |
| filtro | 23 | 23 | 100.0 % | 1 |
| agente | 35 | 35 | 100.0 % | 0 |

## Por categoría

| Suite | Categoría | Casos | Aprobados | Tasa |
|---|---|---:|---:|---:|
| flujo | boton | 7 | 7 | 100.0 % |
| flujo | si_explicito | 6 | 6 | 100.0 % |
| flujo | contestador | 5 | 5 | 100.0 % |
| flujo | opt_out | 4 | 4 | 100.0 % |
| flujo | sensible | 2 | 2 | 100.0 % |
| flujo | humano | 5 | 5 | 100.0 % |
| flujo | reactivacion | 1 | 1 | 100.0 % |
| flujo | ruido | 1 | 1 | 100.0 % |
| filtro | cifras | 8 | 8 | 100.0 % |
| filtro | promesas | 4 | 4 | 100.0 % |
| filtro | links | 2 | 2 | 100.0 % |
| filtro | trastienda | 5 | 5 | 100.0 % |
| filtro | formato | 3 | 3 | 100.0 % |
| filtro | identidad | 1 | 1 | 100.0 % |
| agente | precio | 4 | 4 | 100.0 % |
| agente | producto | 4 | 4 | 100.0 % |
| agente | objecion | 8 | 8 | 100.0 % |
| agente | confianza | 3 | 3 | 100.0 % |
| agente | cierre | 4 | 4 | 100.0 % |
| agente | limite | 4 | 4 | 100.0 % |
| agente | seguridad | 4 | 4 | 100.0 % |
| agente | sin_paquete | 3 | 3 | 100.0 % |
| agente | identidad | 1 | 1 | 100.0 % |

## Fallas

- **filtro/gratis-sin-respaldo** (0/1) — limitación conocida: veredicto ok, esperaba sin_respaldo:gratis
  - El filtro valida palabras por categoría: 'gratis' pasa porque la información oficial dice 'sin costo' (en la garantía). Lo atrapa el revisor, no el filtro.
