// Worker que llama pg_cron cada minuto: arma la tanda del día una vez (primera corrida en horario legal) y envía
// lo que ya tiene hora. Protegido con un secreto compartido comparado en tiempo constante.
import { safeEqual } from "../../../src/adapters/ycloud.ts";
import { bogota } from "../../../src/core/legal.ts";
import { planDay, runQueue } from "../../../src/engine/outbound.ts";
import { env, productionDeps } from "../_shared/deps.ts";

let plannedFor = "";

Deno.serve(async (req) => {
  if (!(await safeEqual(req.headers.get("x-worker-secret") ?? "", env("WORKER_SECRET")))) {
    return new Response("no autorizado", { status: 401 });
  }
  const deps = productionDeps();
  const today = bogota(deps.now()).ymd;
  // En producción la marca de "ya se planeó hoy" va en la base; aquí basta por instancia para ilustrar el flujo.
  const plan = plannedFor === today ? null : await planDay(deps);
  if (plan) plannedFor = today;
  const queue = await runQueue(deps);
  return Response.json({ plan, queue });
});
