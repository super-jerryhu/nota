// Apply the same files as the CLI without rebuilding a previously initialized database.
export function migrate(sql, load) {
  if (!sql("select to_regclass('nota.runs');")) {
    sql(load('20261225000100_nota.sql'))
  }
  if (!sql("select 1 from information_schema.columns where table_schema='nota' and table_name='notes' and column_name='is_question';")) {
    sql(load('20261225000200_history.sql'))
  }
}
