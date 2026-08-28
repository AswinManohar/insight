/**
 * Minimal SQL driver interface. DAOs and Repository code against this only — no op-sqlite
 * or node:sqlite types leak past their respective adapter files. Keeps the data layer
 * testable under Jest (via nodeDriver) while running for real over op-sqlite on device.
 */

export interface QueryResult {
    rows: any[]
}

export interface Db {
    execute(sql: string, params?: unknown[]): Promise<QueryResult>
}
