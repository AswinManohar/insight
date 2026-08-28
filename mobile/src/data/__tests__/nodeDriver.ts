import type { Db } from "../driver"

// node:sqlite is a Node.js built-in (available in the Node version this repo's tests run
// under); it supports FTS5 and BLOB roundtrips, which is all the tests below need. Test-only.
const { DatabaseSync } = require("node:sqlite")

/** In-memory Db backed by Node's built-in sqlite, for use in Jest tests only. */
export function openNodeDb(): Db {
    const conn = new DatabaseSync(":memory:")
    return {
        async execute(sql: string, params: unknown[] = []) {
            const stmt = conn.prepare(sql)
            const trimmed = sql.trim().toUpperCase()
            if (trimmed.startsWith("SELECT") || trimmed.startsWith("WITH")) {
                const rows = stmt.all(...(params as any[]))
                return { rows }
            }
            stmt.run(...(params as any[]))
            return { rows: [] }
        },
    }
}
