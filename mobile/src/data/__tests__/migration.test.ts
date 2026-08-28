import { ClipDao } from "../dao"
import type { Db } from "../driver"
import { migrate, SCHEMA_VERSION } from "../schema"
import { openNodeDb } from "./nodeDriver"

/**
 * v1 shipped `clips` without ctxEmbedding and never set PRAGMA user_version. The v2 migration
 * must upgrade such a database in place without touching existing rows — data loss is
 * unacceptable, so this seeds a real v1 database and asserts everything survives.
 */

/** The clips DDL exactly as v1 created it (schema.ts@73b7645) — no ctxEmbedding. */
const V1_CLIPS = `
    CREATE TABLE IF NOT EXISTS clips (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bookId INTEGER,
        text TEXT NOT NULL,
        pageContext TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        chapter TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'quote',
        note TEXT NOT NULL DEFAULT '',
        tags TEXT NOT NULL DEFAULT '',
        embedding BLOB,
        imagePath TEXT,
        createdAt INTEGER NOT NULL
    )
`

async function seededV1Db(): Promise<Db> {
    const db = openNodeDb()
    await db.execute(`CREATE TABLE books (
        id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
        author TEXT NOT NULL DEFAULT '', createdAt INTEGER NOT NULL)`)
    await db.execute(V1_CLIPS)
    await db.execute("INSERT INTO books (title, author, createdAt) VALUES ('Walden', 'Thoreau', 1)")
    await db.execute(
        `INSERT INTO clips (bookId, text, note, tags, embedding, createdAt)
         VALUES (1, 'the mass of men', 'my note', 'stoicism', ?, 2)`,
        [new Uint8Array([1, 2, 3, 4])],
    )
    return db
}

describe("v1 → v2 migration", () => {
    it("adds ctxEmbedding to an existing v1 database and preserves every seeded row", async () => {
        const db = await seededV1Db()
        await migrate(db)

        const clip = (await new ClipDao(db).byId(1))!
        expect(clip.text).toBe("the mass of men")
        expect(clip.note).toBe("my note")
        expect(clip.tags).toBe("stoicism")
        expect([...(clip.embedding as Uint8Array)]).toEqual([1, 2, 3, 4])
        // Pre-v2 rows have no context vector until something rewrites them.
        expect(clip.ctxEmbedding).toBeNull()

        const v = await db.execute("SELECT * FROM pragma_user_version")
        expect(v.rows[0].user_version).toBe(SCHEMA_VERSION)
    })

    it("is idempotent — running migrate twice neither fails nor duplicates the column", async () => {
        const db = await seededV1Db()
        await migrate(db)
        await migrate(db)
        const cols = await db.execute("SELECT name FROM pragma_table_info('clips')")
        expect(cols.rows.filter((r: any) => r.name === "ctxEmbedding")).toHaveLength(1)
    })

    it("writes and reads the new column after migrating", async () => {
        const db = await seededV1Db()
        await migrate(db)
        const clips = new ClipDao(db)
        const id = await clips.insert({
            bookId: null, text: "t", pageContext: "", summary: "", chapter: "", kind: "quote",
            note: "", tags: "", embedding: null, ctxEmbedding: new Uint8Array([9, 8]),
            imagePath: null, createdAt: 3,
        })
        expect([...((await clips.byId(id))!.ctxEmbedding as Uint8Array)]).toEqual([9, 8])
    })
})
