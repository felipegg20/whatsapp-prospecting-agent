# Agente de prospección B2B por WhatsApp

> **English summary.** A WhatsApp sales agent that cold-contacts local businesses, qualifies replies and books
> demos. The LLM never controls the flow: a deterministic classifier and a state machine decide every transition, the
> LLM only drafts replies, a deterministic verifier blocks ungrounded prices or promises, and a second model reviews
> every reply before it is sent. Sensitive topics go to a human. Daily caps, a rolling 24 h limit, legal contact hours
> and follow-ups are enforced in code. Ships with an evaluation suite (`deno task eval`), 53 automated tests, a local
> simulator and a React dashboard — all runnable without any external account. TypeScript · Deno · Supabase (Postgres,
> Edge Functions, pg_cron) · Claude API · React · Vercel.

## Qué problema resuelve

Un negocio que vende a otros negocios locales (aquí, una agencia ficticia que ofrece páginas web
sencillas a negocios cuya ficha de Google no tiene una) necesita
contactar a cientos de prospectos por WhatsApp, separar el ruido (contestadores automáticos, números equivocados, bajas)
de las respuestas reales y atender las preguntas sin que un modelo de lenguaje invente precios, prometa resultados o
siga escribiéndole a quien dijo que no.

La solución: el LLM solo redacta. Todo lo que puede costar dinero, reputación o el número de WhatsApp lo decide código
que se puede probar.

```mermaid
flowchart LR
  subgraph Entrada
    WA[WhatsApp<br/>proveedor BSP] -->|webhook firmado| WH[Edge Function<br/>webhook]
  end
  WH --> ID{¿evento<br/>repetido?}
  ID -->|sí| X[ignorar]
  ID -->|no| CL[Clasificador<br/>determinista]
  CL -->|intención| SM[Máquina de estados]
  SM -->|paquete / reconfirmación| OB[(outbox)]
  SM -->|respuesta fija| CH
  SM -->|alerta: sensible, compra,<br/>número ajeno| HU[Persona del equipo]
  SM -->|acción ia| AG[Agente Claude<br/>+ herramientas]
  AG --> GU[Filtro determinista<br/>cifras, promesas, links]
  GU -->|pasa| RV[Revisor<br/>segundo modelo]
  GU -->|falla| RT[Segundo intento<br/>con el motivo]
  RV -->|rechaza| RT
  RT -->|vuelve a fallar| HU
  RV -->|aprueba| CH[Canal]
  subgraph Salida
    CR[pg_cron<br/>cada minuto] --> WK[Edge Function<br/>worker]
    WK --> PL[Tanda del día<br/>cupo, horario legal,<br/>tope 24 h, A/B]
    PL --> OB
    OB -->|revalida etapa| CH
  end
  CH --> WA
  DB[(Postgres<br/>trigger de transiciones,<br/>trazas del agente)] -.- SM
  DB -.- AG
```

## Decisiones de diseño

**Control de flujo en código, no en el LLM.** El clasificador decide por el payload del botón y solo acepta un "sí"
de texto si es inequívoco ("sí, ¿cuánto vale?" no lo es). La máquina de estados (`src/core/flow.ts`) es una función
pura: una prueba recorre todas las etapas por todas las intenciones y verifica que nada distinto de un sí produce la
propuesta comercial, y que las bajas son terminales. La misma lista de transiciones se genera como tabla en Postgres y
un trigger rechaza cualquier otra, así que ni un error en otra parte del código puede saltarse el flujo.

**El LLM solo redacta, y nunca sin control.** Los mensajes críticos (apertura, propuesta, seguimientos, despedidas)
son plantillas renderizadas por código. Cuando el agente sí escribe, pasa por dos capas:
1. Un **filtro determinista** (`src/agent/guard.ts`): cada precio y porcentaje debe estar en la información oficial o
   en la salida de una herramienta; cada plazo o conteo con su unidad, en la información o en el chat; links solo de
   dominios permitidos; bloquea promesas que no existen y "trastienda" (hablar de sus instrucciones o del cliente en
   tercera persona). Si el agente afirma una cita que no agendó con la herramienta, también se bloquea.
2. Un **revisor** (`src/agent/reviewer.ts`): un segundo modelo, más capaz, lee la respuesta con el contexto y decide si
   se puede enviar. Atrapa lo que las reglas no ven (contradicciones, respuestas que no contestan, obedecer una
   inyección). Solo corre sobre lo que ya pasó el filtro, para no pagar revisiones de algo que el código ya descartó.

Si algo falla, el agente recibe el motivo y tiene un segundo intento; si vuelve a fallar, sale un mensaje fijo y el
chat pasa a una persona. Nunca silencio, nunca texto sin revisar.

**Temas sensibles y compras van a una persona.** Abogados, denuncias, datos personales o quejas formales los detecta el
clasificador (código, no el modelo). Si el agente promete que "un asesor le escribe" sin llamar la herramienta de pase,
el motor hace el pase igual: el LLM detecta, el código ejecuta. Si una persona del equipo escribe desde la app de
WhatsApp, el bot calla 24 h en ese chat.

**Costos predecibles.** Modelo barato para redactar (Claude Haiku 5.5) y uno más capaz solo para revisar (Claude Sonnet
5.5). Tope de rondas de herramientas, de tokens por respuesta y presupuesto mensual: agotado, el agente no se llama y
el chat pasa a una persona. El prefijo estable del prompt va con caché. En el lado de envíos: 200 aperturas y 50
seguimientos por día (lo que no cabe pasa al día siguiente), tope móvil de personas distintas en cualquier ventana de
24 h, horario legal de contacto comercial de Colombia (Ley 2300, con festivos) y ventanas por nicho fuera de sus horas
pico.

**Trazabilidad.** Cada respuesta del agente queda en `ai_turns`: cada intento con su veredicto (`ok`,
`precio_sin_respaldo:$99.000`, `revision:no responde…`), herramientas con entrada y salida, pase a persona, tokens y
latencia. Cada cambio de etapa queda en `prospect_events`. El panel muestra la traza junto al chat.

**Puertos y adaptadores.** El núcleo solo conoce interfaces: `MessagingChannel`, `LlmProvider`, `Store`. YCloud,
Claude y Supabase son adaptadores; el simulador, la réplica y el almacenamiento en memoria también. Por eso la demo
corre sin cuentas y cambiar de proveedor de WhatsApp es escribir un archivo.

Más detalle: [docs/arquitectura.md](docs/arquitectura.md) (invariantes y modelo de amenazas) y
[docs/evaluaciones.md](docs/evaluaciones.md).

## Panel en vivo

**[whatsapp-prospecting-agent-panel.vercel.app](https://whatsapp-prospecting-agent-panel.vercel.app)**: el panel de React con los datos de la demo (negocios y mensajes ficticios, agente simulado). Tiene tres pestañas: Resumen, Conversaciones y Evaluaciones.

## Correr la demo y las evaluaciones (menos de 5 minutos)

Requisitos: [Deno 2](https://deno.com) y, para el panel, Node 20+. No se necesita ninguna cuenta ni llave.

```sh
git clone <este repo> && cd whatsapp-prospecting-agent

deno task demo     # un día de prospección simulado: 12 negocios ficticios, respuestas, agente, seguimientos
deno task eval     # 89 escenarios en 3 suites; reporte en evals/reportes/ultimo.md
deno task test     # 53 pruebas automatizadas

cd panel && npm install && npm run dev   # panel en http://127.0.0.1:5173 con los datos de la demo
```

Qué muestra la demo: el contestador automático que recibe una reconfirmación en vez de la propuesta, el "no" que
nunca vuelve a recibir mensajes, el número que resulta ser de otro negocio, la inyección de prompt cuyo primer intento
bloquea el filtro, la cita agendada con la herramienta, la persona del equipo que toma el chat, el webhook duplicado que
no produce una segunda respuesta y el seguimiento del día 3.

Con una llave de Claude (copie `.env.example` a `.env`):

```sh
deno task demo --live
deno task eval --live --pasadas 3   # tasa de aprobación por caso, tokens y costo estimado por respuesta
```

### Resultado actual de las evaluaciones

Dos modos: **réplica** (sin red, valida todo lo determinista que rodea al modelo; es la que corre en CI) y **en vivo**
con Claude real, 3 pasadas por caso (corrida del 1-dic-2026: Haiku 5.5 redacta, Sonnet 5.5 revisa; medida con una versión
anterior de los textos de los escenarios, mismos casos y controles).

| Suite | Casos | Réplica | En vivo (3 pasadas) |
|---|---:|---:|---:|
| flujo (clasificador + máquina de estados) | 31 | 31 | 31 (100 %) |
| filtro (verificador determinista, casos adversariales) | 23 | 23 | 23 (100 %) |
| agente (respuesta completa con herramientas y controles) | 35 | 35 | 30 (85,7 %) |

Costo de la corrida en vivo: US$0,61 en total, unos US$0,006 por respuesta. **El agente no llega al 100 % con Claude
real y no se ajustó para que llegara**: los 5 casos que fallaron se clasificaron y se abordaron de distinta forma (un
error del test, dos fallas que cierran del lado seguro, dos falsos positivos del revisor). El análisis y el plan
están en [docs/evaluaciones.md](docs/evaluaciones.md#primera-corrida-en-vivo-qué-falló-y-cómo-se-aborda).

Un caso adicional del filtro está marcado como limitación conocida y se reporta aparte: la validación de palabras como
"gratis" es por categoría, así que pasa si la información oficial dice "sin costo" en otro contexto. Ese caso lo cubre el
revisor, no el filtro.

## Estructura

```
src/core      clasificador, máquina de estados, plantillas, horario legal, límites, A/B (puro, sin E/S)
src/agent     prompt fijo, herramientas, filtro, revisor, segundo intento
src/engine    entrada (webhook → acciones) y salida (tanda → cola)
src/ports     interfaces del canal, el LLM y la persistencia
src/adapters  YCloud, Claude, Supabase · simulador, réplica, memoria
supabase      esquema SQL con trigger de transiciones e idempotencia, pg_cron, Edge Functions
evals         escenarios JSONL y ejecutor con reporte por suite y categoría
tests         pruebas unitarias y de integración
demo          datos ficticios y simulación
panel         React + Vite (desplegable en Vercel)
```

## Uso en producción

Este repositorio es la versión limpia de un sistema que operó con negocios reales en Colombia. Cifras agregadas de
producción, del 15 de octubre al 28 de noviembre de 2026 (sin contar números de prueba):

| Métrica | Valor |
|---|---:|
| Negocios locales prospectados | 485 |
| Mensajes enviados | 1.314 |
| Negocios con respuesta humana (sin contar contestadores) | 62 (12,8 %; 17,1 % de los que recibieron el mensaje) |
| Negocios que pidieron ver la propuesta comercial | 33 |
| Contestadores automáticos detectados y filtrados por el clasificador | 91 negocios |
| Bajas respetadas de inmediato | 14 |

El dato de los contestadores fue el aprendizaje más importante: 91 de los 143 negocios que "respondieron" lo hicieron
con un mensaje automático de WhatsApp Business. Medir respuesta humana y no cualquier respuesta cambió la lectura de
los experimentos A/B de la apertura, y por eso el clasificador separa esos casos antes de que lleguen al agente.

La versión de producción tenía además lo que aquí se simplificó: multi-tenant con RLS, verificación de la ficha de Google
justo antes de cada envío y un panel con autenticación (ver [docs/arquitectura.md](docs/arquitectura.md)).

## Stack

TypeScript · Deno · Supabase (Postgres, Edge Functions, pg_cron, Vault) · Claude API (Haiku 5.5 redacta, Sonnet 5.5
revisa) · React + Vite · Vercel · GitHub Actions.

---

Versión de portafolio: sin marca, sin datos ni credenciales reales.
