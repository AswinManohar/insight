import { BookDao, Clip, ClipDao } from "../dao"
import type { Db } from "../driver"
import { migrate } from "../schema"
import { fromBytes, toBytes } from "../vectors"
import { openNodeDb } from "./nodeDriver"

async function freshDb(): Promise<Db> {
    const db = openNodeDb()
    await migrate(db)
    return db
}

function makeClip(overrides: Partial<Omit<Clip, "id">> = {}): Omit<Clip, "id"> {
    return {
        bookId: null,
        text: "a highlighted passage",
        pageContext: "",
        summary: "",
        chapter: "",
        kind: "quote",
        note: "",
        tags: "",
        embedding: null,
        ctxEmbedding: null,
        imagePath: null,
        createdAt: Date.now(),
        ...overrides,
    }
}

describe("schema", () => {
    it("creates cleanly", async () => {
        await freshDb()
    })
})

describe("BookDao", () => {
    it("inserts and reads back a book", async () => {
        const db = await freshDb()
        const books = new BookDao(db)
        const id = await books.insert({ title: "Meditations", author: "Marcus Aurelius", createdAt: 1 })
        const book = await books.byId(id)
        expect(book).toEqual({ id, title: "Meditations", author: "Marcus Aurelius", createdAt: 1 })
    })

    it("deleteOrphans removes only books with no clips", async () => {
        const db = await freshDb()
        const books = new BookDao(db)
        const clips = new ClipDao(db)
        const keepId = await books.insert({ title: "Kept", author: "", createdAt: 1 })
        const orphanId = await books.insert({ title: "Orphan", author: "", createdAt: 1 })
        await clips.insert(makeClip({ bookId: keepId }))

        await books.deleteOrphans()

        expect(await books.byId(keepId)).not.toBeNull()
        expect(await books.byId(orphanId)).toBeNull()
    })
})

describe("ClipDao", () => {
    it("inserts and reads back a clip", async () => {
        const db = await freshDb()
        const clips = new ClipDao(db)
        const id = await clips.insert(makeClip({ text: "hello world" }))
        const clip = await clips.byId(id)
        expect(clip?.text).toBe("hello world")
    })

    it("roundtrips an embedding BLOB byte-identically", async () => {
        const db = await freshDb()
        const clips = new ClipDao(db)
        const vec = new Float32Array([0.1, -0.2, 0.3, 0.999, -1])
        const id = await clips.insert(makeClip({ embedding: toBytes(vec) }))
        const clip = await clips.byId(id)
        expect(clip?.embedding).not.toBeNull()
        expect(fromBytes(clip!.embedding!)).toEqual(vec)
    })

    it("allWithBook joins title/author, and is null for an orphan clip", async () => {
        const db = await freshDb()
        const books = new BookDao(db)
        const clips = new ClipDao(db)
        const bookId = await books.insert({ title: "Meditations", author: "Marcus Aurelius", createdAt: 1 })
        await clips.insert(makeClip({ text: "with book", bookId }))
        await clips.insert(makeClip({ text: "orphan" }))

        const all = await clips.allWithBook()

        const withBook = all.find((c) => c.clip.text === "with book")
        const orphan = all.find((c) => c.clip.text === "orphan")
        expect(withBook?.bookTitle).toBe("Meditations")
        expect(withBook?.bookAuthor).toBe("Marcus Aurelius")
        expect(orphan?.bookTitle).toBeNull()
        expect(orphan?.bookAuthor).toBeNull()
    })

    describe("full-text search", () => {
        it("finds a clip by a prefix term, tracks updates, and is empty after delete", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const id = await clips.insert(makeClip({ text: "the quiet discipline of stoicism" }))

            expect(await clips.ftsIds("stoic*")).toEqual([id])

            const clip = (await clips.byId(id))!
            await clips.update({ ...clip, text: "an entirely different subject: gardening" })
            expect(await clips.ftsIds("stoic*")).toEqual([])
            expect(await clips.ftsIds("garden*")).toEqual([id])

            await clips.delete(clip)
            expect(await clips.ftsIds("garden*")).toEqual([])
        })
    })

    it("all() returns every clip ordered newest first", async () => {
        const db = await freshDb()
        const clips = new ClipDao(db)
        await clips.insert(makeClip({ text: "older", createdAt: 1 }))
        await clips.insert(makeClip({ text: "newer", createdAt: 2 }))

        const all = await clips.all()

        expect(all.map((c) => c.text)).toEqual(["newer", "older"])
    })

    it("byBook() returns only clips for that book, ordered newest first", async () => {
        const db = await freshDb()
        const books = new BookDao(db)
        const clips = new ClipDao(db)
        const bookId = await books.insert({ title: "Meditations", author: "", createdAt: 1 })
        const otherBookId = await books.insert({ title: "Other", author: "", createdAt: 1 })
        await clips.insert(makeClip({ text: "first", bookId, createdAt: 1 }))
        await clips.insert(makeClip({ text: "second", bookId, createdAt: 2 }))
        await clips.insert(makeClip({ text: "unrelated", bookId: otherBookId, createdAt: 3 }))

        const result = await clips.byBook(bookId)

        expect(result.map((c) => c.text)).toEqual(["second", "first"])
    })

    it("embeddings() returns only clips with a non-null embedding", async () => {
        const db = await freshDb()
        const clips = new ClipDao(db)
        const vec = new Float32Array([1, 0, 0])
        const withEmb = await clips.insert(makeClip({ embedding: toBytes(vec) }))
        await clips.insert(makeClip({ text: "no embedding" }))

        const result = await clips.embeddings()

        expect(result.map((r) => r.id)).toEqual([withEmb])
        expect(fromBytes(result[0].embedding)).toEqual(vec)
    })
})
