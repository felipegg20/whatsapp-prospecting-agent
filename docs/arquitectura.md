# Arquitectura

## Capas

```
src/
  core/      lógica pura y determinista: clasificador, máquina de estados, plantillas, horario legal, límites, A/B
  agent/     el LLM y sus controles: prompt fijo, herramientas, filtro (guard), revisor, segundo intento
  engine/    orquestación: entrada (webhook → acciones) y salida (tanda del día → cola → envío)
  ports/     interfaces: MessagingChannel, LlmProvider, Store
  adapters/  implementaciones: YCloud / simulador, Claude / réplica, Supabase / memoria
supabase/    esquema SQL (trigger de transiciones, índice de idempotencia, pg_cron) y Edge Functions
demo/        datos ficticios y simulación de punta a punta
evals/       escenarios (JSONL) y ejecutor con reporte
panel/       React + Vite, lee los JSON de la demo y de las evaluaciones
```

`core/` no importa nada de `agent/`, `engine/` ni `adapters/`. El núcleo no sabe qué proveedor de WhatsApp, qué modelo
ni qué base de datos hay detrás: eso se decide en un solo lugar (`supabase/functions/_shared/deps.ts` en producción,
`demo/run.ts` en la demo).

## Flujo de un mensaje entrante

1. **Webhook**: firma HMAC sobre el cuerpo crudo, ventana anti-repetición de 300 s, límite de tamaño. Responde 200 y
   procesa en segundo plano.
2. **Idempotencia**: el id del proveedor se registra una sola vez (índice único). Un reintento no produce otra respuesta.
3. **Clasificador** (`core/classify.ts`): payload del botón primero; texto libre después. Detecta contestadores
   automáticos (son la mayoría de las "respuestas" en frío), números ajenos, bajas y temas sensibles. Un texto solo es
   "sí" si es inequívoco.
4. **Máquina de estados** (`core/flow.ts`): de (etapa, intención) a (etapa siguiente, acciones). Las acciones son
   cerradas: paquete por plantilla, reconfirmación, respuesta fija, alerta o `ia`.
5. **Agente**, solo si la acción es `ia`: redacta con herramientas → filtro determinista → revisor (segundo modelo) →
   segundo intento si algo falla → mensaje fijo y pase a persona si vuelve a fallar.
6. **Persistencia**: la base rechaza transiciones que no estén en la lista blanca generada desde `flow.ts`.

## Flujo de salida

- `planDay` (una vez al día): prospectos objetivo + seguimientos vencidos → cupo diario (200 + 50) → A/B (parejo hasta
  tener datos, luego Thompson sampling) → horas por nicho fuera de su pico y dentro del horario legal (Ley 2300) → tope
  móvil de 24 h → `outbox`.
- `runQueue` (cada minuto, pg_cron): cada fila se revalida justo antes de salir (si la etapa cambió, se cancela). Un
  error de cuenta del proveedor (sin saldo) detiene la cola en vez de quemar la tanda.

## Invariantes

| # | Invariante | Dónde se garantiza |
|---|---|---|
| I1 | El LLM no decide transiciones ni sobre qué registro actúa | `flow.ts`; contexto inyectado en `ToolCtx` |
| I2 | La propuesta comercial solo sale tras un sí explícito, una vez | `flow.ts` + prueba que recorre todas las etapas e intenciones |
| I3 | Ningún precio, porcentaje ni plazo sale sin respaldo en la información oficial | `agent/guard.ts` |
| I4 | Toda respuesta del LLM pasa el filtro y el revisor antes de enviarse | `agent/agent.ts`, `agent/rescue.ts` |
| I5 | Un evento repetido no produce otra respuesta; todo envío se registra antes de salir | índice único, `outbox` |
| I6 | Si una persona del equipo escribe, el bot calla 24 h en ese chat | eco del proveedor → `humano` + pausa |
| I7 | Bajas y números ajenos son terminales | `flow.ts` + lista blanca |
| I8 | El texto del cliente es dato, nunca instrucción | reglas fijas, revisor (regla 7), filtro de trastienda |
| I9 | Costo acotado: cupo diario, rondas de herramientas, tokens de salida y presupuesto mensual | `config.ts`, `core/limits.ts` |

## Modelo de amenazas (resumen)

| Amenaza | Control |
|---|---|
| Webhook falso o repetido | HMAC en tiempo constante, ventana de 300 s, idempotencia |
| Inyección de prompt | Reglas fijas antes del prompt del negocio, herramientas con permisos mínimos, filtro y revisor; escenarios adversariales en las evaluaciones |
| Precio o promesa inventados | Filtro determinista sobre cifras, palabras con respaldo y frases vetadas |
| Fuga de datos de terceros | Las herramientas solo ven al prospecto actual; escenario `datos-de-terceros` |
| Abuso de costo | Topes por día, por respuesta y por mes |
| Bloqueo del número por Meta | Horario legal, ventanas por nicho, tope móvil, respeto inmediato de bajas |
| Secretos | Solo variables de entorno y Vault; nada en código ni en migraciones |

## Lo que la versión de producción tenía y esta no

Multi-tenant con RLS por `tenant_id`, candado por conversación con agrupación de ráfagas, verificación de la ficha de
Google justo antes de cada envío, plantillas consultadas a Meta antes de la tanda, panel con autenticación y registro de
acciones, y búsqueda de prospectos con proveedores externos. Se dejaron fuera para que la demo corra sin cuentas; la
arquitectura (puertos y adaptadores) es la misma.
