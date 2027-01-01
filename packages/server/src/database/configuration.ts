/** How the service connects to its database: a Postgres URL or an embedded PGlite directory. */
export type DatabaseConfiguration =
  | { kind: "postgres"; url: string }
  | { kind: "pglite"; dataDir: string | null };
