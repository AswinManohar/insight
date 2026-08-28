import type { Db } from "./driver"

/** Bump when the schema changes; migrations keyed by the version they migrate *to*. */
export const SCHEMA_VERSION = 2

const CREATE_BOOKS = `
    CREATE TABLE IF NOT EXISTS books (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        author TEXT NOT NULL DEFAULT '',
        createdAt INTEGER NOT NULL
    )
`

const CREATE_CLIPS = `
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
        ctxEmbedding BLOB,
        imagePath TEXT,
        createdAt INTEGER NOT NULL
    )
`

const CREATE_CLIPS_BOOKID_INDEX = `CREATE INDEX IF NOT EXISTS index_clips_bookId ON clips(bookId)`
const CREATE_CLIPS_CREATEDAT_INDEX = `CREATE INDEX IF NOT EXISTS index_clips_createdAt ON clips(createdAt)`

// External-content FTS5 table mirroring Room's @Fts4(contentEntity = ClipEntity::class):
// the index stores no data of its own, just a lookup back to clips.rowid, so it must be
// kept in sync by hand with triggers on insert/delete/update.
const CREATE_CLIPS_FTS = `
    CREATE VIRTUAL TABLE IF NOT EXISTS clips_fts USING fts5(
        text, summary, tags, chapter, note,
        content='clips', content_rowid='id'
    )
`

const CREATE_FTS_INSERT_TRIGGER = `
    CREATE TRIGGER IF NOT EXISTS clips_ai AFTER INSERT ON clips BEGIN
        INSERT INTO clips_fts(rowid, text, summary, tags, chapter, note)
        VALUES (new.id, new.text, new.summary, new.tags, new.chapter, new.note);
    END
`

const CREATE_FTS_DELETE_TRIGGER = `
    CREATE TRIGGER IF NOT EXISTS clips_ad AFTER DELETE ON clips BEGIN
        INSERT INTO clips_fts(clips_fts, rowid, text, summary, tags, chapter, note)
        VALUES ('delete', old.id, old.text, old.summary, old.tags, old.chapter, old.note);
    END
`

const CREATE_FTS_UPDATE_TRIGGER = `
    CREATE TRIGGER IF NOT EXISTS clips_au AFTER UPDATE ON clips BEGIN
        INSERT INTO clips_fts(clips_fts, rowid, text, summary, tags, chapter, note)
        VALUES ('delete', old.id, old.text, old.summary, old.tags, old.chapter, old.note);
        INSERT INTO clips_fts(rowid, text, summary, tags, chapter, note)
        VALUES (new.id, new.text, new.summary, new.tags, new.chapter, new.note);
    END
`

/**
 * Creates the schema if not already present, and upgrades existing databases in place.
 *
 * v1 shipped without ever setting `PRAGMA user_version`, so an existing install and a fresh
 * database both report version 0 — the version pragma alone cannot distinguish them. Column
 * presence can: the v1→v2 step (ctxEmbedding, the context-block vector adopted by the
 * chunk-granularity eval — see docs/rag-architecture.md, 2026-08-26) is guarded by inspecting
 * `pragma table_info` rather than the version, which also makes it idempotent. Existing clips
 * keep ctxEmbedding NULL — search treats that as "no context vector" and scores on the text
 * vector alone, so nothing breaks while a backfill has not run.
 */
export async function migrate(db: Db): Promise<void> {
    await db.execute(CREATE_BOOKS)
    await db.execute(CREATE_CLIPS)
    const cols = await db.execute("SELECT name FROM pragma_table_info('clips')")
    if (!cols.rows.some((r) => r.name === "ctxEmbedding")) {
        await db.execute("ALTER TABLE clips ADD COLUMN ctxEmbedding BLOB")
    }
    await db.execute(CREATE_CLIPS_BOOKID_INDEX)
    await db.execute(CREATE_CLIPS_CREATEDAT_INDEX)
    await db.execute(CREATE_CLIPS_FTS)
    await db.execute(CREATE_FTS_INSERT_TRIGGER)
    await db.execute(CREATE_FTS_DELETE_TRIGGER)
    await db.execute(CREATE_FTS_UPDATE_TRIGGER)
    await db.execute(`PRAGMA user_version = ${SCHEMA_VERSION}`)
}
