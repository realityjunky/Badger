import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

// Each file migrates an isolated database. Limit simultaneous PGlite startups
// on large hosts and keep the tighter Postgres lock budget.
const databaseWorkers =
  process.env["BADGER_TEST_DATABASE_URL"] === undefined ? 8 : 4;

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    maxWorkers:
      availableParallelism() > databaseWorkers ? databaseWorkers : undefined,
    testTimeout: 30_000,
  },
});
