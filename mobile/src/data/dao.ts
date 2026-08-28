import type { Db } from "./driver"

export interface Book {
    id: number
    title: string
    author: string
    createdAt: number
}

export interface Clip {
    id: number
    bookId: number | null
    /** The text the user highlighted. */
    text: string
    /** Full OCR text of the page (context for the LLM, and for retrieval). */
    pageContext: string
    summary: string
    chapter: string
    /** "quote" | "insight" | "idea" — how the reader wants to file this. */
    kind: string
    /** The reader's own note / why it mattered. */
    note: string
    /** Comma-separated lowercase tags. */
    tags: string
    /** L2-normalised embedding of `text`, stored little-endian float32. */
    embedding: Uint8Array | null
    /** Embedding of the context block (attribution, chapter, tags, summary, note). NULL when
     *  the clip has no context, or was saved before v2 and not yet backfilled. */
    ctxEmbedding: Uint8Array | null
    imagePath: string | null
    createdAt: number
}

export function tagList(clip: Clip): string[] {
    return clip.tags.split(",").map((t) => t.trim()).filter((t) => t.length > 0)
}

export interface ClipWithBook {
    clip: Clip
    bookTitle: string | null
    bookAuthor: string | null
}

export interface IdEmbedding {
    id: number
    embedding: Uint8Array
}

function toBook(row: any): Book {
    return { id: row.id, title: row.title, author: row.author, createdAt: row.createdAt }
}

function toClip(row: any): Clip {
    return {
        id: row.id,
        bookId: row.bookId ?? null,
        text: row.text,
        pageContext: row.pageContext,
        summary: row.summary,
        chapter: row.chapter,
        kind: row.kind,
        note: row.note,
        tags: row.tags,
        embedding: row.embedding ? new Uint8Array(row.embedding) : null,
        ctxEmbedding: row.ctxEmbedding ? new Uint8Array(row.ctxEmbedding) : null,
        imagePath: row.imagePath ?? null,
        createdAt: row.createdAt,
    }
}

export class BookDao {
    constructor(private db: Db) {}

    async insert(book: Omit<Book, "id">): Promise<number> {
        const r = await this.db.execute(
            "INSERT INTO books (title, author, createdAt) VALUES (?, ?, ?)",
            [book.title, book.author, book.createdAt],
        )
        return (r as any).insertId ?? (await this.lastInsertId())
    }

    private async lastInsertId(): Promise<number> {
        const r = await this.db.execute("SELECT last_insert_rowid() AS id")
        return r.rows[0].id
    }

    async update(book: Book): Promise<void> {
        await this.db.execute(
            "UPDATE books SET title = ?, author = ?, createdAt = ? WHERE id = ?",
            [book.title, book.author, book.createdAt, book.id],
        )
    }

    async all(): Promise<Book[]> {
        const r = await this.db.execute("SELECT * FROM books")
        return r.rows.map(toBook)
    }

    async byId(id: number): Promise<Book | null> {
        const r = await this.db.execute("SELECT * FROM books WHERE id = ?", [id])
        return r.rows.length > 0 ? toBook(r.rows[0]) : null
    }

    async deleteOrphans(): Promise<void> {
        await this.db.execute(
            "DELETE FROM books WHERE id NOT IN (SELECT DISTINCT bookId FROM clips WHERE bookId IS NOT NULL)",
        )
    }
}

export class ClipDao {
    constructor(private db: Db) {}

    async insert(clip: Omit<Clip, "id">): Promise<number> {
        await this.db.execute(
            `INSERT INTO clips
                (bookId, text, pageContext, summary, chapter, kind, note, tags, embedding, ctxEmbedding, imagePath, createdAt)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                clip.bookId,
                clip.text,
                clip.pageContext,
                clip.summary,
                clip.chapter,
                clip.kind,
                clip.note,
                clip.tags,
                clip.embedding,
                clip.ctxEmbedding,
                clip.imagePath,
                clip.createdAt,
            ],
        )
        const r = await this.db.execute("SELECT last_insert_rowid() AS id")
        return r.rows[0].id
    }

    async update(clip: Clip): Promise<void> {
        await this.db.execute(
            `UPDATE clips SET
                bookId = ?, text = ?, pageContext = ?, summary = ?, chapter = ?,
                kind = ?, note = ?, tags = ?, embedding = ?, ctxEmbedding = ?, imagePath = ?, createdAt = ?
             WHERE id = ?`,
            [
                clip.bookId,
                clip.text,
                clip.pageContext,
                clip.summary,
                clip.chapter,
                clip.kind,
                clip.note,
                clip.tags,
                clip.embedding,
                clip.ctxEmbedding,
                clip.imagePath,
                clip.createdAt,
                clip.id,
            ],
        )
    }

    async delete(clip: Clip): Promise<void> {
        await this.db.execute("DELETE FROM clips WHERE id = ?", [clip.id])
    }

    async byId(id: number): Promise<Clip | null> {
        const r = await this.db.execute("SELECT * FROM clips WHERE id = ?", [id])
        return r.rows.length > 0 ? toClip(r.rows[0]) : null
    }

    async all(): Promise<Clip[]> {
        const r = await this.db.execute("SELECT * FROM clips ORDER BY createdAt DESC")
        return r.rows.map(toClip)
    }

    async byBook(bookId: number): Promise<Clip[]> {
        const r = await this.db.execute(
            "SELECT * FROM clips WHERE bookId = ? ORDER BY createdAt DESC",
            [bookId],
        )
        return r.rows.map(toClip)
    }

    async allWithBook(): Promise<ClipWithBook[]> {
        const r = await this.db.execute(
            `SELECT clips.*, books.title AS bookTitle, books.author AS bookAuthor
             FROM clips LEFT JOIN books ON clips.bookId = books.id
             ORDER BY clips.createdAt DESC`,
        )
        return r.rows.map((row: any) => ({
            clip: toClip(row),
            bookTitle: row.bookTitle ?? null,
            bookAuthor: row.bookAuthor ?? null,
        }))
    }

    async ftsIds(query: string): Promise<number[]> {
        const r = await this.db.execute(
            `SELECT clips.id FROM clips
             JOIN clips_fts ON clips.id = clips_fts.rowid
             WHERE clips_fts MATCH ?`,
            [query],
        )
        return r.rows.map((row: any) => row.id)
    }

    async embeddings(): Promise<IdEmbedding[]> {
        const r = await this.db.execute("SELECT id, embedding FROM clips WHERE embedding IS NOT NULL")
        return r.rows.map((row: any) => ({ id: row.id, embedding: new Uint8Array(row.embedding) }))
    }
}
