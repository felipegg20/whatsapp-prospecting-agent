// Regenera la lista blanca de transiciones de la migración desde src/core/flow.ts.
//   deno task gen-sql
import { allowedTransitions } from "../src/core/flow.ts";

export const MIGRATION = new URL("../supabase/migrations/20261201000000_esquema.sql", import.meta.url);
const START = "-- @transiciones inicio";
const END = "-- @transiciones fin";

export function render(): string {
  const rows = allowedTransitions().map(([a, b]) => `  ('${a}', '${b}')`);
  return `${START}\ninsert into public.stage_transitions (from_stage, to_stage) values\n${rows.join(",\n")};\n${END}`;
}

export function fill(sql: string): string {
  const i = sql.indexOf(START), j = sql.indexOf(END);
  if (i < 0 || j < 0) throw new Error("la migración no tiene los marcadores de transiciones");
  return sql.slice(0, i) + render() + sql.slice(j + END.length);
}

if (import.meta.main) {
  const sql = await Deno.readTextFile(MIGRATION);
  await Deno.writeTextFile(MIGRATION, fill(sql));
  console.log(`${allowedTransitions().length} transiciones escritas en ${MIGRATION.pathname}`);
}
