import { open } from "@op-engineering/op-sqlite"

import type { Db } from "./driver"

/**
 * Thin runtime adapter wrapping op-sqlite to the {@link Db} interface. This is the only
 * file in the data layer that imports op-sqlite; it is not exercised by tests.
 */
export function openOpSqliteDb(name: string = "insight.db"): Db {
    const conn = open({ name })
    return {
        async execute(sql: string, params?: unknown[]) {
            const result = await conn.execute(sql, params as any[])
            return { rows: result.rows ?? [] }
        },
    }
}
