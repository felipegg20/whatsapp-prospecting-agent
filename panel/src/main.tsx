import { StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

// ---------- Tipos de los JSON que escriben `deno task demo` y `deno task eval` ----------
interface Message {
  id: number;
  direction: "in" | "out" | "human";
  body: string;
  status: string;
  kind: string | null;
  intent: string | null;
  at: string;
}
interface Prospect {
  id: number;
  name: string;
  category: string | null;
  phone: string;
  ficha: { website: string | null; redes: boolean };
  stage: string;
  arm: string | null;
  messages: Message[];
}
interface Turn {
  prospectId: number;
  at: string;
  model: string;
  attempts: Array<{ raw: string; verdict: string }>;
  text: string | null;
  blocked: string | null;
  tools: Array<{ name: string; input: unknown; output: string }>;
  handoff: string | null;
  inputTokens: number;
  outputTokens: number;
}
interface DemoData {
  generatedAt: string;
  mode: string;
  prospects: Prospect[];
  alerts: Array<{ prospectId: number | null; reason: string; at: string }>;
  turns: Turn[];
  events: Array<{ prospectId: number; from: string; to: string; event: string; at: string }>;
  citas: Array<{ prospectId: number; fecha: string; franja: string }>;
  plans: Array<{ fecha: string; aperturas: number; seguimientos: number; aplazados: number }>;
  config: { limits: Record<string, number>; models: { agent: string; reviewer: string } };
}
interface EvalCase {
  suite: string;
  id: string;
  categoria: string;
  pasadas: number;
  aprobadas: number;
  fallas: string[];
  limitacion?: string;
  muestra?: string;
}
interface EvalReport {
  fecha: string;
  modo: string;
  pasadas: number;
  summary: Record<string, { casos: number; aprobados: number; tasa: number }>;
  results: EvalCase[];
}

// ---------- Utilidades ----------
const STAGE_LABEL: Record<string, string> = {
  nuevo: "Nuevo",
  apertura_enviada: "Apertura enviada",
  reconfirmacion_enviada: "Reconfirmación",
  seguimiento_enviado: "Seguimiento",
  cierre_enviado: "Cierre enviado",
  interesado: "Interesado",
  paquete_enviado: "Propuesta enviada",
  conversacion: "Conversación (agente)",
  cita_agendada: "Cita agendada",
  humano: "Con una persona",
  opt_out: "No quiere mensajes",
  numero_ajeno: "Número ajeno",
  cerrado: "Cerrado",
  ganado: "Ganado",
};
const FUNNEL = ["apertura_enviada", "conversacion", "paquete_enviado", "cita_agendada", "humano", "opt_out"];
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)} %` : "—");
const hora = (iso: string) => new Date(iso).toLocaleString("es-CO", { timeZone: "America/Bogota", weekday: "short", hour: "2-digit", minute: "2-digit" });
const maskPhone = (p: string) => p.replace(/(\+\d{2})\d+(\d{2})$/, "$1 ••• ••• ••$2");

function useJson<T>(url: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${r.status}`)))).then(setData).catch((e) => setError(String(e)));
  }, [url]);
  return { data, error };
}

// ---------- Páginas ----------
function Resumen({ d }: { d: DemoData }) {
  const contacted = d.prospects.filter((p) => p.messages.some((m) => m.direction === "out"));
  const human = contacted.filter((p) => p.messages.some((m) => m.direction === "in" && m.intent && !["auto", "ajeno", "ignorar"].includes(m.intent)));
  const anyReply = contacted.filter((p) => p.messages.some((m) => m.direction === "in"));
  const blocked = d.turns.flatMap((t) => t.attempts).filter((a) => !a.verdict.startsWith("ok")).length;
  const tokens = d.turns.reduce((s, t) => s + t.inputTokens + t.outputTokens, 0);
  const byStage = new Map<string, number>();
  for (const p of d.prospects) byStage.set(p.stage, (byStage.get(p.stage) ?? 0) + 1);
  const max = Math.max(...byStage.values());
  return (
    <>
      <div className="kpis">
        <Kpi label="Negocios contactados" value={contacted.length} />
        <Kpi label="Respondieron (cualquier respuesta)" value={anyReply.length} sub={pct(anyReply.length, contacted.length)} />
        <Kpi label="Respuesta humana (sin contestadores)" value={human.length} sub={pct(human.length, contacted.length)} />
        <Kpi label="Citas agendadas" value={d.citas.length} />
        <Kpi label="Alertas para una persona" value={d.alerts.length} />
        <Kpi label="Intentos del agente bloqueados" value={blocked} sub={`${d.turns.length} turnos · ${tokens.toLocaleString("es-CO")} tokens`} />
      </div>
      <div className="grid2">
        <section className="card">
          <h2>Etapas</h2>
          {[...byStage.entries()].sort((a, b) => b[1] - a[1]).map(([s, n]) => (
            <div className="bar" key={s}>
              <span>{STAGE_LABEL[s] ?? s}</span>
              <div className="track">
                <div className={`fill ${FUNNEL.includes(s) ? "" : "muted"}`} style={{ width: `${(100 * n) / max}%` }} />
              </div>
              <b>{n}</b>
            </div>
          ))}
        </section>
        <section className="card">
          <h2>Alertas</h2>
          <ul className="list">
            {d.alerts.map((a, i) => (
              <li key={i}>
                <span className="tag warn">{a.reason}</span> {d.prospects.find((p) => p.id === a.prospectId)?.name ?? "—"}
              </li>
            ))}
          </ul>
          <h2>Tandas y límites</h2>
          <table>
            <thead>
              <tr>
                <th>Día</th>
                <th>Aperturas</th>
                <th>Seguimientos</th>
                <th>Aplazados</th>
              </tr>
            </thead>
            <tbody>
              {d.plans.map((p) => (
                <tr key={p.fecha}>
                  <td>{p.fecha}</td>
                  <td>{p.aperturas}</td>
                  <td>{p.seguimientos}</td>
                  <td>{p.aplazados}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="note">
            Topes: {d.config.limits.aperturasPorDia} aperturas y {d.config.limits.seguimientosPorDia} seguimientos por día; máximo{" "}
            {d.config.limits.topeMovil24h} personas en cualquier ventana de 24 h. Modelos: {d.config.models.agent} redacta,{" "}
            {d.config.models.reviewer} revisa.
          </p>
        </section>
      </div>
    </>
  );
}

function Kpi({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div className="kpi">
      <div className="value">{value}</div>
      <div className="label">{label}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

function Conversaciones({ d }: { d: DemoData }) {
  const withMsgs = d.prospects.filter((p) => p.messages.length);
  const [sel, setSel] = useState(withMsgs[0]?.id);
  const p = d.prospects.find((x) => x.id === sel);
  const turns = d.turns.filter((t) => t.prospectId === sel);
  const events = d.events.filter((e) => e.prospectId === sel);
  return (
    <div className="chatlayout">
      <aside className="card">
        {withMsgs.map((x) => (
          <button key={x.id} className={`row ${x.id === sel ? "active" : ""}`} onClick={() => setSel(x.id)}>
            <b>{x.name}</b>
            <span className={`tag stage-${x.stage}`}>{STAGE_LABEL[x.stage] ?? x.stage}</span>
          </button>
        ))}
      </aside>
      {p && (
        <section className="card">
          <header className="chathead">
            <div>
              <h2>{p.name}</h2>
              <span className="note">
                {p.category} · {maskPhone(p.phone)} · {p.ficha.website ?? (p.ficha.redes ? "sin web, solo redes" : "sin web ni redes")} · variante {p.arm ?? "—"}
              </span>
            </div>
            <span className={`tag stage-${p.stage}`}>{STAGE_LABEL[p.stage]}</span>
          </header>
          <div className="chat">
            {p.messages.map((m) => (
              <div key={m.id} className={`msg ${m.direction}`}>
                <div className="bubble">{m.body}</div>
                <div className="meta">
                  {hora(m.at)} · {m.direction === "in" ? `intención: ${m.intent}` : m.direction === "human" ? "equipo (desde la app)" : `${m.kind ?? ""} · ${m.status}`}
                </div>
              </div>
            ))}
          </div>
          <h3>Transiciones</h3>
          <p className="note">{events.map((e) => `${e.from} → ${e.to} (${e.event})`).join(" · ") || "—"}</p>
          <h3>Traza del agente</h3>
          {turns.length === 0 && <p className="note">En este chat no intervino el agente: lo resolvieron el clasificador y la máquina de estados.</p>}
          {turns.map((t, i) => (
            <div className="trace" key={i}>
              {t.attempts.map((a, j) => (
                <div key={j} className="attempt">
                  <span className={`tag ${a.verdict.startsWith("ok") ? "ok" : "bad"}`}>intento {j + 1}: {a.verdict}</span>
                  <code>{a.raw}</code>
                </div>
              ))}
              {t.tools.map((x, j) => (
                <div key={j} className="attempt">
                  <span className="tag">herramienta: {x.name}</span>
                  <code>{JSON.stringify(x.input)} → {x.output.slice(0, 160)}</code>
                </div>
              ))}
              <p className="note">
                {t.model} · {t.inputTokens + t.outputTokens} tokens {t.handoff ? `· pase a persona: ${t.handoff}` : ""}
              </p>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function Evaluaciones() {
  const { data: r, error } = useJson<EvalReport>("./eval-report.json");
  const [onlyFails, setOnlyFails] = useState(false);
  const cats = useMemo(() => {
    const m = new Map<string, { suite: string; cat: string; n: number; ok: number }>();
    for (const c of r?.results ?? []) {
      if (c.limitacion) continue;
      const k = `${c.suite}|${c.categoria}`;
      const v = m.get(k) ?? { suite: c.suite, cat: c.categoria, n: 0, ok: 0 };
      v.n++;
      if (c.aprobadas === c.pasadas) v.ok++;
      m.set(k, v);
    }
    return [...m.values()];
  }, [r]);
  if (error) return <p className="note">No hay reporte. Corra <code>deno task eval</code>.</p>;
  if (!r) return null;
  const rows = r.results.filter((c) => !onlyFails || c.aprobadas < c.pasadas);
  return (
    <>
      <div className="kpis">
        {Object.entries(r.summary).map(([s, v]) => <Kpi key={s} label={`Suite ${s}`} value={v.aprobados} sub={`de ${v.casos} · ${pct(v.aprobados, v.casos)}`} />)}
      </div>
      <p className="note">
        {new Date(r.fecha).toLocaleString("es-CO")} · modo {r.modo === "claude" ? `Claude real, ${r.pasadas} pasadas por caso` : "réplica (sin red)"}
      </p>
      <div className="grid2">
        <section className="card">
          <h2>Por categoría</h2>
          <table>
            <thead>
              <tr>
                <th>Suite</th>
                <th>Categoría</th>
                <th>Aprobados</th>
              </tr>
            </thead>
            <tbody>
              {cats.map((c) => (
                <tr key={c.suite + c.cat}>
                  <td>{c.suite}</td>
                  <td>{c.cat}</td>
                  <td>
                    {c.ok}/{c.n}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card">
          <h2>
            Casos <label className="note"><input type="checkbox" checked={onlyFails} onChange={(e) => setOnlyFails(e.target.checked)} /> solo fallas</label>
          </h2>
          <ul className="list">
            {rows.map((c) => (
              <li key={c.suite + c.id}>
                <span className={`tag ${c.aprobadas === c.pasadas ? "ok" : c.limitacion ? "warn" : "bad"}`}>{c.aprobadas}/{c.pasadas}</span> <b>{c.suite}/{c.id}</b>
                {c.muestra && <div className="note">“{c.muestra}”</div>}
                {c.fallas.length > 0 && <div className="note">{c.fallas.join(" · ")}</div>}
                {c.limitacion && <div className="note">Limitación conocida: {c.limitacion}</div>}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}

// ---------- App ----------
const TABS = { resumen: "Resumen", chats: "Conversaciones", evals: "Evaluaciones" } as const;
type Tab = keyof typeof TABS;

function App() {
  const { data, error } = useJson<DemoData>("./demo-data.json");
  const [tab, setTab] = useState<Tab>((location.hash.slice(1) as Tab) in TABS ? (location.hash.slice(1) as Tab) : "resumen");
  useEffect(() => void (location.hash = tab), [tab]);
  return (
    <div className="app">
      <header className="top">
        <div>
          <h1>Agente de prospección por WhatsApp</h1>
          <span className="note">Panel de demostración · datos ficticios{data ? ` · agente ${data.mode}` : ""}</span>
        </div>
        <nav>
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <button key={t} className={t === tab ? "active" : ""} onClick={() => setTab(t)}>
              {TABS[t]}
            </button>
          ))}
        </nav>
      </header>
      <main>
        {error && tab !== "evals" && <p className="note">No hay datos. Corra <code>deno task demo</code> en la raíz del repo.</p>}
        {data && tab === "resumen" && <Resumen d={data} />}
        {data && tab === "chats" && <Conversaciones d={data} />}
        {tab === "evals" && <Evaluaciones />}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
