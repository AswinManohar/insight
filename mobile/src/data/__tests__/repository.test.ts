import type { Analysis } from "../../ai/prompts"
import type { Embedder, LlmGateway } from "../../ai/types"
import { BookDao, ClipDao } from "../dao"
import type { Db } from "../driver"
import { contextBlock, Repository, SIM_RELATED, SIM_SAME_BOOK } from "../repository"
import { migrate } from "../schema"
import { toBytes } from "../vectors"

/** Deterministic fake embedder: known strings map to fixed unit vectors, everything
 * else maps to an orthogonal vector, so cosine scores in tests are exact and predictable. */
function fakeEmbedder(known: Record<string, Float32Array>, fallback = new Float32Array([0, 0, 1])): Embedder {
    return {
        async embed(text: string) {
            return known[text] ?? fallback
        },
    }
}

function analysisOf(overrides: Partial<Analysis> = {}): Analysis {
    return {
        title: "",
        author: "",
        confidence: 0,
        chapter: "",
        summary: "",
        tags: [],
        kind: "quote",
        source: "heuristic",
        ...overrides,
    }
}

async function freshDb(): Promise<Db> {
    const { openNodeDb } = await import("./nodeDriver")
    const db = openNodeDb()
    await migrate(db)
    return db
}

describe("Repository", () => {
    it("save() creates a book and stores a normalised embedding", async () => {
        const db = await freshDb()
        const vec = new Float32Array([1, 0, 0])
        const embedder = fakeEmbedder({ "a passage": vec })
        const repo = new Repository(db, embedder)

        const id = await repo.save({
            text: "a passage", pageContext: "page context", analysis: analysisOf({ summary: "s", chapter: "c" }),
            title: "My Book", author: "Author Name", tags: ["Tag1", "tag1", "xy"], kind: "quote", note: "note",
        })

        const clip = await repo.clip(id)
        expect(clip?.tags).toBe("tag1,xy")
        const book = clip?.bookId ? await repo.book(clip.bookId) : null
        expect(book?.title).toBe("My Book")
        expect(book?.author).toBe("Author Name")
    })

    it("findOrCreateBook reuses a fuzzy-matching title and fills in a blank author", async () => {
        const db = await freshDb()
        const books = new BookDao(db)
        const bookId = await books.insert({ title: "The Meditations", author: "", createdAt: 1 })
        const embedder = fakeEmbedder({})
        const repo = new Repository(db, embedder)

        const id = await repo.save({
            text: "text", pageContext: "", analysis: analysisOf(), title: "meditations", author: "Marcus Aurelius", tags: [], kind: "quote", note: "",
        })

        const clip = await repo.clip(id)
        expect(clip?.bookId).toBe(bookId)
        const book = await repo.book(bookId)
        expect(book?.author).toBe("Marcus Aurelius")
    })

    it("findOrCreateBook matches titles across a leading article and punctuation differences", async () => {
        const db = await freshDb()
        const books = new BookDao(db)
        const bookId = await books.insert({ title: "The Second Mountain!", author: "David Brooks", createdAt: 1 })
        const embedder = fakeEmbedder({})
        const repo = new Repository(db, embedder)

        const id = await repo.save({
            text: "text", pageContext: "", analysis: analysisOf(), title: "Second Mountain", author: "", tags: [], kind: "quote", note: "",
        })

        const clip = await repo.clip(id)
        expect(clip?.bookId).toBe(bookId)
    })

    it("findOrCreateBook does not fuzzy-match a punctuation-only title against a real title", async () => {
        const db = await freshDb()
        const books = new BookDao(db)
        const bookId = await books.insert({ title: "!!!", author: "", createdAt: 1 })
        const embedder = fakeEmbedder({})
        const repo = new Repository(db, embedder)

        const id = await repo.save({
            text: "text", pageContext: "", analysis: analysisOf(), title: "Real Book", author: "", tags: [], kind: "quote", note: "",
        })

        const clip = await repo.clip(id)
        expect(clip?.bookId).not.toBe(bookId)
    })

    it("findOrCreateBook does not fuzzy-match an empty-string title against a real title", async () => {
        const db = await freshDb()
        const books = new BookDao(db)
        const bookId = await books.insert({ title: "", author: "", createdAt: 1 })
        const embedder = fakeEmbedder({})
        const repo = new Repository(db, embedder)

        const id = await repo.save({
            text: "text", pageContext: "", analysis: analysisOf(), title: "Real Book", author: "", tags: [], kind: "quote", note: "",
        })

        const clip = await repo.clip(id)
        expect(clip?.bookId).not.toBe(bookId)
    })

    it("findOrCreateBook still strips a leading article when matching (regression)", async () => {
        const db = await freshDb()
        const books = new BookDao(db)
        const bookId = await books.insert({ title: "The Republic", author: "Plato", createdAt: 1 })
        const embedder = fakeEmbedder({})
        const repo = new Repository(db, embedder)

        const id = await repo.save({
            text: "text", pageContext: "", analysis: analysisOf(), title: "Republic", author: "", tags: [], kind: "quote", note: "",
        })

        const clip = await repo.clip(id)
        expect(clip?.bookId).toBe(bookId)
    })

    it("findOrCreateBook still does a fuzzy substring match (regression)", async () => {
        const db = await freshDb()
        const books = new BookDao(db)
        const bookId = await books.insert({ title: "Dune", author: "Frank Herbert", createdAt: 1 })
        const embedder = fakeEmbedder({})
        const repo = new Repository(db, embedder)

        const id = await repo.save({
            text: "text", pageContext: "", analysis: analysisOf(), title: "Dune Messiah", author: "", tags: [], kind: "quote", note: "",
        })

        const clip = await repo.clip(id)
        expect(clip?.bookId).toBe(bookId)
    })

it("update() reassigns a clip's book and cleans up the old orphaned book", async () => {
        const db = await freshDb()
        const embedder = fakeEmbedder({})
        const repo = new Repository(db, embedder)
        const id = await repo.save({ text: "text", pageContext: "", analysis: analysisOf(), title: "Old Book", author: "", tags: [], kind: "quote", note: "" })
        const clip = (await repo.clip(id))!
        const oldBookId = clip.bookId!

        await repo.update({ clip, title: "New Book", author: "New Author" })

        const updated = (await repo.clip(id))!
        expect(updated.bookId).not.toBe(oldBookId)
        const newBook = await repo.book(updated.bookId!)
        expect(newBook?.title).toBe("New Book")
        expect(await repo.book(oldBookId)).toBeNull()
    })

    it("update() clears the book when title is blank", async () => {
        const db = await freshDb()
        const embedder = fakeEmbedder({})
        const repo = new Repository(db, embedder)
        const id = await repo.save({ text: "text", pageContext: "", analysis: analysisOf(), title: "Some Book", author: "", tags: [], kind: "quote", note: "" })
        const clip = (await repo.clip(id))!

        await repo.update({ clip, title: "", author: "" })

        expect((await repo.clip(id))?.bookId).toBeNull()
    })

    it("delete() removes the clip and cleans up an orphaned book", async () => {
        const db = await freshDb()
        const embedder = fakeEmbedder({})
        const repo = new Repository(db, embedder)
        const id = await repo.save({ text: "text", pageContext: "", analysis: analysisOf(), title: "Solo Book", author: "", tags: [], kind: "quote", note: "" })
        const clip = (await repo.clip(id))!
        const bookId = clip.bookId!

        await repo.delete(clip)

        expect(await repo.clip(id)).toBeNull()
        expect(await repo.book(bookId)).toBeNull()
    })

    describe("search / related / clusters", () => {
        const vA = new Float32Array([1, 0, 0])
        const vB = new Float32Array([0, 1, 0]) // orthogonal to vA -> cosine 0, below SIM_FLOOR
        const near = new Float32Array([0.99, Math.sqrt(1 - 0.99 * 0.99), 0]) // close to vA

        it("search returns empty for a blank/whitespace query", async () => {
            const db = await freshDb()
            const repo = new Repository(db, fakeEmbedder({}))
            expect(await repo.search("", [])).toEqual([])
            expect(await repo.search("   ", [])).toEqual([])
        })

        it("search drops a weak hit below the score floor", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const { toBytes } = await import("../vectors")
            await clips.insert({
                bookId: null, text: "totally unrelated gardening notes", pageContext: "", summary: "",
                chapter: "", kind: "quote", note: "", tags: "",
                embedding: toBytes(vB), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const embedder = fakeEmbedder({ query: vA }) // orthogonal to vB -> semantic score 0
            const repo = new Repository(db, embedder)
            const all = await clips.allWithBook()

            const hits = await repo.search("query", all)

            expect(hits).toEqual([])
        })

        it("search boosts a hit whose tags match the query even with a weak semantic score", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const { toBytes } = await import("../vectors")
            await clips.insert({
                bookId: null, text: "irrelevant text", pageContext: "", summary: "",
                chapter: "", kind: "quote", note: "", tags: "stoicism",
                embedding: toBytes(vB), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const embedder = fakeEmbedder({ stoicism: vA })
            const repo = new Repository(db, embedder)
            const all = await clips.allWithBook()

            const hits = await repo.search("stoicism", all)

            expect(hits).toHaveLength(1)
            expect(hits[0].clip.clip.tags).toBe("stoicism")
        })

        it("search boosts a hit whose book title matches the query", async () => {
            const db = await freshDb()
            const books = new BookDao(db)
            const clips = new ClipDao(db)
            const { toBytes } = await import("../vectors")
            const bookId = await books.insert({ title: "Meditations", author: "", createdAt: 1 })
            await clips.insert({
                bookId, text: "irrelevant text", pageContext: "", summary: "",
                chapter: "", kind: "quote", note: "", tags: "",
                embedding: toBytes(vB), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const embedder = fakeEmbedder({ meditations: vA })
            const repo = new Repository(db, embedder)
            const all = await clips.allWithBook()

            const hits = await repo.search("meditations", all)

            expect(hits).toHaveLength(1)
            expect(hits[0].clip.bookTitle).toBe("Meditations")
        })

        it("search boosts a hit that matches via full-text keyword search", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const { toBytes } = await import("../vectors")
            await clips.insert({
                bookId: null, text: "the quiet discipline of stoicism", pageContext: "", summary: "",
                chapter: "", kind: "quote", note: "", tags: "",
                embedding: toBytes(vB), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const embedder = fakeEmbedder({ stoic: vA })
            const repo = new Repository(db, embedder)
            const all = await clips.allWithBook()

            const hits = await repo.search("stoic", all)

            expect(hits).toHaveLength(1)
            expect(hits[0].keyword).toBe(true)
        })

        it("search falls back to no keyword matches when the FTS query is malformed", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const { toBytes } = await import("../vectors")
            await clips.insert({
                bookId: null, text: "some passage", pageContext: "", summary: "",
                chapter: "", kind: "quote", note: "", tags: "",
                embedding: toBytes(vA), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const embedder = fakeEmbedder({ "(": vA })
            const repo = new Repository(db, embedder)
            const all = await clips.allWithBook()

            // "(" alone becomes the malformed FTS term "(*", which fts5 rejects; search()
            // must swallow that error and fall back to zero keyword hits rather than throwing.
            const hits = await repo.search("(", all)

            expect(hits).toHaveLength(1)
            expect(hits[0].keyword).toBe(false)
        })

        it("search ranks a semantically close clip above an unrelated one, and applies keyword/tag/book boosts", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const { toBytes } = await import("../vectors")
            const closeId = await clips.insert({
                bookId: null, text: "stoic reflections on anger", pageContext: "", summary: "",
                chapter: "", kind: "quote", note: "", tags: "",
                embedding: toBytes(near), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const farId = await clips.insert({
                bookId: null, text: "totally unrelated gardening notes", pageContext: "", summary: "",
                chapter: "", kind: "quote", note: "", tags: "",
                embedding: toBytes(vB), ctxEmbedding: null, imagePath: null, createdAt: 2,
            })

            const embedder = fakeEmbedder({ query: vA })
            const repo = new Repository(db, embedder)
            const all = await clips.allWithBook()

            const hits = await repo.search("query", all)

            const ids = hits.map((h) => h.clip.clip.id)
            expect(ids).toContain(closeId)
            expect(ids.indexOf(closeId)).toBeLessThan(ids.indexOf(farId) === -1 ? Infinity : ids.indexOf(farId))
            // far clip's semantic score is ~0, below the 0.3 score floor with no other boosts
            expect(ids).not.toContain(farId)
        })

        it("related returns neighbours above SIM_RELATED, sorted by similarity", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const { toBytes } = await import("../vectors")
            const meId = await clips.insert({
                bookId: null, text: "me", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(vA), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const closeId = await clips.insert({
                bookId: null, text: "close", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(near), ctxEmbedding: null, imagePath: null, createdAt: 2,
            })
            await clips.insert({
                bookId: null, text: "far", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(vB), ctxEmbedding: null, imagePath: null, createdAt: 3,
            })

            const repo = new Repository(db, fakeEmbedder({}))
            const all = await clips.allWithBook()
            const related = await repo.related(meId, all)

            expect(related).toHaveLength(1)
            expect(related[0][0].clip.id).toBe(closeId)
            // sanity check the fixture is actually above the threshold
            const { cosine } = await import("../vectors")
            expect(cosine(vA, near)).toBeGreaterThan(SIM_RELATED)
        })

        it("related returns empty when the clip has no embedding", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const id = await clips.insert({
                bookId: null, text: "no embedding", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: null, ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const repo = new Repository(db, fakeEmbedder({}))
            const all = await clips.allWithBook()

            expect(await repo.related(id, all)).toEqual([])
        })

        it("related returns empty when no neighbour is above SIM_RELATED", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const { toBytes } = await import("../vectors")
            const meId = await clips.insert({
                bookId: null, text: "me", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(vA), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            await clips.insert({
                bookId: null, text: "far", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(vB), ctxEmbedding: null, imagePath: null, createdAt: 2,
            })
            const repo = new Repository(db, fakeEmbedder({}))
            const all = await clips.allWithBook()

            expect(await repo.related(meId, all)).toEqual([])
        })

        it("clusters returns empty when fewer than 2 clips have embeddings", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const { toBytes } = await import("../vectors")
            await clips.insert({
                bookId: null, text: "only one", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(vA), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            await clips.insert({
                bookId: null, text: "no embedding", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: null, ctxEmbedding: null, imagePath: null, createdAt: 2,
            })
            const repo = new Repository(db, fakeEmbedder({}))
            const all = await clips.allWithBook()

            expect(await repo.clusters(all)).toEqual([])
        })

        it("clusters falls back to a summary-derived label when clipped clips have no tags", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const { toBytes } = await import("../vectors")
            await clips.insert({
                bookId: null, text: "a", pageContext: "", summary: "an untagged theme about mountains",
                chapter: "", kind: "quote", note: "", tags: "",
                embedding: toBytes(vA), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            await clips.insert({
                bookId: null, text: "b", pageContext: "", summary: "second untagged clip",
                chapter: "", kind: "quote", note: "", tags: "",
                embedding: toBytes(near), ctxEmbedding: null, imagePath: null, createdAt: 2,
            })
            const repo = new Repository(db, fakeEmbedder({}))
            const all = await clips.allWithBook()

            const clusters = await repo.clusters(all)

            // allWithBook() orders newest-first, so the fallback label comes from whichever
            // clip lands first in the cluster's id list -- the more recently created one.
            expect(clusters).toHaveLength(1)
            expect(clusters[0].label).toBe("second untagged clip")
        })

        it("clusters groups similar clips and labels by dominant tags", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const { toBytes } = await import("../vectors")
            await clips.insert({
                bookId: null, text: "a", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "stoicism,virtue",
                embedding: toBytes(vA), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            await clips.insert({
                bookId: null, text: "b", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "stoicism",
                embedding: toBytes(near), ctxEmbedding: null, imagePath: null, createdAt: 2,
            })
            await clips.insert({
                bookId: null, text: "c", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "gardening",
                embedding: toBytes(vB), ctxEmbedding: null, imagePath: null, createdAt: 3,
            })

            const repo = new Repository(db, fakeEmbedder({}))
            const all = await clips.allWithBook()
            const clusters = await repo.clusters(all)

            expect(clusters.length).toBeGreaterThanOrEqual(1)
            const stoicCluster = clusters.find((c) => c.clipIds.length === 2)
            expect(stoicCluster?.label).toContain("stoicism")
        })
    })

    describe("analyze", () => {
        function fakeLlm(overrides: Partial<LlmGateway> = {}): LlmGateway {
            return {
                isReady: true,
                unavailableReason: null,
                generate: async () => "",
                ...overrides,
            }
        }

        it("falls back to heuristics when there is no LLM", async () => {
            const db = await freshDb()
            const repo = new Repository(db, fakeEmbedder({}))

            const a = await repo.analyze("some passage", "CHAPTER ONE\nThe Long Title\nbody text")

            expect(a.source).toBe("heuristic")
            expect(a.title).toBe("The Long Title")
        })

        it("uses the LLM's parsed result when it returns valid JSON", async () => {
            const db = await freshDb()
            const llm = fakeLlm({
                generate: async () =>
                    JSON.stringify({
                        title: "Meditations", author: "Marcus Aurelius", confidence: 0.9,
                        chapter: "Book 2", summary: "On duty.", tags: ["stoicism"], kind: "insight",
                    }),
            })
            const repo = new Repository(db, fakeEmbedder({}), llm)

            const a = await repo.analyze("passage", "context")

            expect(a.source).toBe("llm")
            expect(a.title).toBe("Meditations")
            expect(a.author).toBe("Marcus Aurelius")
        })

        it("falls back to heuristics without throwing when the LLM returns garbage", async () => {
            const db = await freshDb()
            const llm = fakeLlm({ generate: async () => "not json at all" })
            const repo = new Repository(db, fakeEmbedder({}), llm)

            const a = await repo.analyze("some passage", "CHAPTER ONE\nThe Long Title\nbody text")

            expect(a.source).toBe("heuristic")
            expect(a.title).toBe("The Long Title")
        })

        it("falls back to heuristics without throwing when the LLM throws", async () => {
            const db = await freshDb()
            const llm = fakeLlm({
                generate: async () => {
                    throw new Error("network down")
                },
            })
            const repo = new Repository(db, fakeEmbedder({}), llm)

            const a = await repo.analyze("some passage", "CHAPTER ONE\nThe Long Title\nbody text")

            expect(a.source).toBe("heuristic")
            expect(a.title).toBe("The Long Title")
        })

        it("snaps to an existing book when the title fuzzy-matches, filling a blank author", async () => {
            const db = await freshDb()
            const books = new BookDao(db)
            await books.insert({ title: "The Second Mountain", author: "David Brooks", createdAt: 1 })
            const llm = fakeLlm({
                generate: async () =>
                    JSON.stringify({
                        title: "second mountain", author: "", confidence: 0.9,
                        chapter: "", summary: "", tags: [], kind: "quote",
                    }),
            })
            const repo = new Repository(db, fakeEmbedder({}), llm)

            const a = await repo.analyze("passage", "context")

            expect(a.title).toBe("The Second Mountain")
            expect(a.author).toBe("David Brooks")
        })

        it("adopts an existing book via embedding when the title is blank and similarity clears the threshold", async () => {
            const db = await freshDb()
            const books = new BookDao(db)
            const clips = new ClipDao(db)
            const bookId = await books.insert({ title: "Meditations", author: "Marcus Aurelius", createdAt: 1 })
            const bookVec = new Float32Array([1, 0, 0])
            await clips.insert({
                bookId, text: "existing clip", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(bookVec), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const passageVec = new Float32Array([1, 0, 0])
            const embedder = fakeEmbedder({ "new passage": passageVec })
            const repo = new Repository(db, embedder)

            const a = await repo.analyze("new passage", "no useful context here")

            expect(a.title).toBe("Meditations")
            expect(a.author).toBe("Marcus Aurelius")
            expect(a.confidence).toBeGreaterThanOrEqual(SIM_SAME_BOOK)
        })

        it("returns the base result unchanged when the title is blank and no book clears the threshold", async () => {
            const db = await freshDb()
            const books = new BookDao(db)
            const clips = new ClipDao(db)
            const bookId = await books.insert({ title: "Meditations", author: "Marcus Aurelius", createdAt: 1 })
            const bookVec = new Float32Array([1, 0, 0])
            await clips.insert({
                bookId, text: "existing clip", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(bookVec), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const unrelatedVec = new Float32Array([0, 1, 0])
            const embedder = fakeEmbedder({ "new passage": unrelatedVec })
            const repo = new Repository(db, embedder)

            const a = await repo.analyze("new passage", "no useful context here")

            expect(a.title).toBe("")
        })

        it("does not append an author suffix for a known book with a blank author", async () => {
            const db = await freshDb()
            const books = new BookDao(db)
            await books.insert({ title: "Some Book", author: "", createdAt: 1 })
            const llm = fakeLlm({
                generate: async () =>
                    JSON.stringify({
                        title: "Unrelated Title", author: "", confidence: 0.9,
                        chapter: "", summary: "", tags: [], kind: "quote",
                    }),
            })
            const repo = new Repository(db, fakeEmbedder({}), llm)

            const a = await repo.analyze("passage", "context")

            expect(a.title).toBe("Unrelated Title")
        })

        it("keeps the base author when the matched existing book has a blank author", async () => {
            const db = await freshDb()
            const books = new BookDao(db)
            await books.insert({ title: "Meditations", author: "", createdAt: 1 })
            const llm = fakeLlm({
                generate: async () =>
                    JSON.stringify({
                        title: "meditations", author: "Marcus Aurelius", confidence: 0.9,
                        chapter: "", summary: "", tags: [], kind: "quote",
                    }),
            })
            const repo = new Repository(db, fakeEmbedder({}), llm)

            const a = await repo.analyze("passage", "context")

            expect(a.title).toBe("Meditations")
            expect(a.author).toBe("Marcus Aurelius")
        })

        it("picks the best-matching book by embedding centroid across multiple candidate books", async () => {
            const db = await freshDb()
            const books = new BookDao(db)
            const clips = new ClipDao(db)
            const bookA = await books.insert({ title: "Book A", author: "", createdAt: 1 })
            const bookB = await books.insert({ title: "Book B", author: "", createdAt: 1 })
            await clips.insert({
                bookId: bookA, text: "a", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(new Float32Array([1, 0, 0])),
                ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            await clips.insert({
                bookId: bookB, text: "b", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(new Float32Array([0, 1, 0])),
                ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const passageVec = new Float32Array([1, 0, 0])
            const embedder = fakeEmbedder({ "new passage": passageVec })
            const repo = new Repository(db, embedder)

            const a = await repo.analyze("new passage", "no useful context here")

            expect(a.title).toBe("Book A")
        })

        it("ignores an orphaned book id when finding the best embedding match", async () => {
            const db = await freshDb()
            const books = new BookDao(db)
            const clips = new ClipDao(db)
            const bookId = await books.insert({ title: "Ghost Book", author: "", createdAt: 1 })
            await clips.insert({
                bookId, text: "a", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(new Float32Array([1, 0, 0])),
                ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            // Delete the book directly so the clip's bookId now points nowhere.
            await db.execute("DELETE FROM books WHERE id = ?", [bookId])
            const passageVec = new Float32Array([1, 0, 0])
            const embedder = fakeEmbedder({ "new passage": passageVec })
            const repo = new Repository(db, embedder)

            const a = await repo.analyze("new passage", "no useful context here")

            expect(a.title).toBe("")
        })

        it("triggers the embedding path on low confidence even when a title is present", async () => {
            const db = await freshDb()
            const books = new BookDao(db)
            const clips = new ClipDao(db)
            const bookId = await books.insert({ title: "Meditations", author: "Marcus Aurelius", createdAt: 1 })
            const bookVec = new Float32Array([1, 0, 0])
            await clips.insert({
                bookId, text: "existing clip", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(bookVec), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const passageVec = new Float32Array([1, 0, 0])
            const llm = fakeLlm({
                generate: async () =>
                    JSON.stringify({
                        title: "Some Unrelated Book", author: "", confidence: 0.1,
                        chapter: "", summary: "", tags: [], kind: "quote",
                    }),
            })
            const embedder = fakeEmbedder({ "new passage": passageVec })
            const repo = new Repository(db, embedder, llm)

            const a = await repo.analyze("new passage", "context")

            expect(a.title).toBe("Meditations")
            expect(a.author).toBe("Marcus Aurelius")
        })
    })

    describe("ask", () => {
        function fakeLlm(overrides: Partial<LlmGateway> = {}): LlmGateway {
            return {
                isReady: true,
                unavailableReason: null,
                generate: async () => "",
                ...overrides,
            }
        }

        it("returns the no-relevant-highlights answer with no sources when nothing matches", async () => {
            const db = await freshDb()
            const repo = new Repository(db, fakeEmbedder({}))

            const result = await repo.ask("what about gardening?", [])

            expect(result.answer).toBe("No saved highlights are relevant to that yet.")
            expect(result.sources).toEqual([])
        })

        it("explains why the LLM is unavailable while still returning sources", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const qVec = new Float32Array([1, 0, 0])
            await clips.insert({
                bookId: null, text: "anger passage", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(qVec), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const embedder = fakeEmbedder({ "anger": qVec })
            const llm = fakeLlm({ isReady: false, unavailableReason: "You're offline." })
            const repo = new Repository(db, embedder, llm)
            const all = await clips.allWithBook()

            const result = await repo.ask("anger", all)

            expect(result.answer).toContain("You're offline.")
            expect(result.answer).toContain("Here are the most relevant highlights:")
            expect(result.sources.length).toBeGreaterThan(0)
        })

        it("uses a default unavailable reason when there is no LLM gateway at all", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const qVec = new Float32Array([1, 0, 0])
            await clips.insert({
                bookId: null, text: "anger passage", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(qVec), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const embedder = fakeEmbedder({ "anger": qVec })
            const repo = new Repository(db, embedder)
            const all = await clips.allWithBook()

            const result = await repo.ask("anger", all)

            expect(result.answer).toContain("Here are the most relevant highlights:")
            expect(result.sources.length).toBeGreaterThan(0)
        })

        it("labels sources with the book title and author when the clip belongs to a book", async () => {
            const db = await freshDb()
            const books = new BookDao(db)
            const clips = new ClipDao(db)
            const bookId = await books.insert({ title: "Meditations", author: "Marcus Aurelius", createdAt: 1 })
            const qVec = new Float32Array([1, 0, 0])
            await clips.insert({
                bookId, text: "on anger and patience", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(qVec), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const embedder = fakeEmbedder({ "anger": qVec })
            let sentPrompt = ""
            const llm = fakeLlm({
                generate: async (prompt: string) => {
                    sentPrompt = prompt
                    return "answer"
                },
            })
            const repo = new Repository(db, embedder, llm)
            const all = await clips.allWithBook()

            await repo.ask("anger", all)

            expect(sentPrompt).toContain("Marcus Aurelius")
        })

        it("returns an error answer for a thrown non-Error value", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const qVec = new Float32Array([1, 0, 0])
            await clips.insert({
                bookId: null, text: "on anger and patience", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(qVec), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const embedder = fakeEmbedder({ "anger": qVec })
            const llm = fakeLlm({
                generate: async () => {
                    throw "boom"
                },
            })
            const repo = new Repository(db, embedder, llm)
            const all = await clips.allWithBook()

            const result = await repo.ask("anger", all)

            expect(result.answer).toBe("AI error: boom")
        })

        it("sends the question and retrieved clip text to the LLM and returns its trimmed answer", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const qVec = new Float32Array([1, 0, 0])
            await clips.insert({
                bookId: null, text: "on anger and patience", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(qVec), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const embedder = fakeEmbedder({ "anger": qVec })
            let sentPrompt = ""
            const llm = fakeLlm({
                generate: async (prompt: string) => {
                    sentPrompt = prompt
                    return "  Be patient. [1]  "
                },
            })
            const repo = new Repository(db, embedder, llm)
            const all = await clips.allWithBook()

            const result = await repo.ask("anger", all)

            expect(sentPrompt).toContain("anger")
            expect(sentPrompt).toContain("on anger and patience")
            expect(result.answer).toBe("Be patient. [1]")
            expect(result.sources.length).toBeGreaterThan(0)
        })

        it("returns an error answer instead of throwing when generate() throws", async () => {
            const db = await freshDb()
            const clips = new ClipDao(db)
            const qVec = new Float32Array([1, 0, 0])
            await clips.insert({
                bookId: null, text: "on anger and patience", pageContext: "", summary: "", chapter: "",
                kind: "quote", note: "", tags: "", embedding: toBytes(qVec), ctxEmbedding: null, imagePath: null, createdAt: 1,
            })
            const embedder = fakeEmbedder({ "anger": qVec })
            const llm = fakeLlm({
                generate: async () => {
                    throw new Error("boom")
                },
            })
            const repo = new Repository(db, embedder, llm)
            const all = await clips.allWithBook()

            const result = await repo.ask("anger", all)

            expect(result.answer).toContain("AI error")
            expect(result.sources.length).toBeGreaterThan(0)
        })
    })
})

describe("contextBlock and the context vector (E4 / context-max)", () => {
    it("renders only the fields that exist, and returns '' for a clip with no context", () => {
        expect(
            contextBlock({ title: "Walden", author: "Thoreau", chapter: "Economy",
                tags: ["stoicism", "simplicity"], summary: "S.", note: "N." }),
        ).toBe("Walden — Thoreau\nChapter: Economy\nTags: stoicism, simplicity\nSummary: S.\nNote: N.")
        expect(contextBlock({ title: "", author: "A", chapter: "", tags: [], summary: "", note: "" }))
            .toBe("A")
        expect(contextBlock({ title: "", author: "", chapter: "", tags: [], summary: "", note: "" }))
            .toBe("")
    })

    it("save() stores a context vector, and none when the clip has no context at all", async () => {
        const db = await freshDb()
        const passage = new Float32Array([1, 0, 0])
        const ctxVec = new Float32Array([0, 1, 0])
        const block = contextBlock({ title: "My Book", author: "Author Name",
            chapter: "c", tags: ["tag1", "xy"], summary: "s", note: "note" })
        const repo = new Repository(db, fakeEmbedder({ "a passage": passage, [block]: ctxVec }))

        const id = await repo.save({
            text: "a passage", pageContext: "", analysis: analysisOf({ summary: "s", chapter: "c" }),
            title: "My Book", author: "Author Name", tags: ["Tag1", "tag1", "xy"], kind: "quote", note: "note",
        })
        const { fromBytes } = await import("../vectors")
        expect([...fromBytes((await repo.clip(id))!.ctxEmbedding as Uint8Array)]).toEqual([0, 1, 0])

        const bareId = await repo.save({
            text: "a passage", pageContext: "", analysis: analysisOf(),
            title: "", author: "", tags: [], kind: "quote", note: "",
        })
        expect((await repo.clip(bareId))!.ctxEmbedding).toBeNull()
    })

    it("update() recomputes the context vector from the edited note — it never goes stale", async () => {
        const db = await freshDb()
        const oldBlock = contextBlock({ title: "", author: "", chapter: "", tags: [], summary: "", note: "old" })
        const newBlock = contextBlock({ title: "", author: "", chapter: "", tags: [], summary: "", note: "new" })
        const repo = new Repository(db, fakeEmbedder({
            "a passage": new Float32Array([1, 0, 0]),
            [oldBlock]: new Float32Array([0, 1, 0]),
            [newBlock]: new Float32Array([0, 0, 1]),
        }))
        const id = await repo.save({
            text: "a passage", pageContext: "", analysis: analysisOf(),
            title: "", author: "", tags: [], kind: "quote", note: "old",
        })

        await repo.update({ clip: { ...(await repo.clip(id))!, note: "new" }, title: "", author: "" })

        const { fromBytes } = await import("../vectors")
        expect([...fromBytes((await repo.clip(id))!.ctxEmbedding as Uint8Array)]).toEqual([0, 0, 1])
    })

    it("search() finds a clip through its context vector when the passage vector misses", async () => {
        const db = await freshDb()
        const clips = new ClipDao(db)
        const { toBytes } = await import("../vectors")
        const qv = new Float32Array([0, 1, 0])
        // Passage vector orthogonal to the query; context vector aligned with it.
        await clips.insert({
            bookId: null, text: "archaic passage prose", pageContext: "", summary: "plain summary",
            chapter: "", kind: "quote", note: "", tags: "",
            embedding: toBytes(new Float32Array([1, 0, 0])), ctxEmbedding: toBytes(qv),
            imagePath: null, createdAt: 1,
        })
        const repo = new Repository(db, fakeEmbedder({ query: qv }))

        const hits = await repo.search("query", await clips.allWithBook())

        expect(hits).toHaveLength(1)
        expect(hits[0].semantic).toBe(1) // max(0, 1) → the context vector carried the hit
    })
})

describe("keyword channel, two tiers (E1)", () => {
    const vA = new Float32Array([1, 0, 0])
    const vB = new Float32Array([0, 1, 0])

    async function seed(db: Db, text: string, vec: Float32Array) {
        const { toBytes } = await import("../vectors")
        return new ClipDao(db).insert({
            bookId: null, text, pageContext: "", summary: "", chapter: "", kind: "quote",
            note: "", tags: "", embedding: toBytes(vec), ctxEmbedding: null, imagePath: null, createdAt: 1,
        })
    }

    it("one out-of-vocabulary word no longer empties the channel — a partial match is still a keyword hit", async () => {
        const db = await freshDb()
        await seed(db, "the quiet discipline of stoicism", vA)
        const repo = new Repository(db, fakeEmbedder({ "stoic gardening": vA }))

        const hits = await repo.search("stoic gardening", await new ClipDao(db).allWithBook())

        expect(hits).toHaveLength(1)
        expect(hits[0].keyword).toBe(true) // before E1: "stoic* gardening*" AND'd → no hit
    })

    it("a partial keyword match alone cannot surface a semantically unrelated clip", async () => {
        const db = await freshDb()
        await seed(db, "the quiet discipline of stoicism", vB) // orthogonal to the query
        const repo = new Repository(db, fakeEmbedder({ "stoic gardening": vA }))

        const hits = await repo.search("stoic gardening", await new ClipDao(db).allWithBook())

        expect(hits).toEqual([]) // 0 + 0.05 tie-break is below the 0.3 floor
    })

    it("a full keyword match still surfaces on its own — exact lookup keeps working", async () => {
        const db = await freshDb()
        await seed(db, "the quiet discipline of stoicism", vB)
        const repo = new Repository(db, fakeEmbedder({ "quiet discipline": vA }))

        const hits = await repo.search("quiet discipline", await new ClipDao(db).allWithBook())

        expect(hits).toHaveLength(1)
        expect(hits[0].keyword).toBe(true)
    })

    it("a partial match only breaks ties between equally relevant clips, it does not outrank a stronger one", async () => {
        const db = await freshDb()
        // cosine 0.90 vs 0.95: a 0.05 cosine gap is ~0.13 relevance, well above the 0.05
        // tie-break — a genuinely stronger semantic hit must stay on top.
        const near = new Float32Array([0.9, Math.sqrt(1 - 0.81), 0])
        const stronger = new Float32Array([0.95, Math.sqrt(1 - 0.9025), 0])
        const tiedWithKw = await seed(db, "stoicism and other things", near)
        const tiedNoKw = await seed(db, "unrelated words entirely", near)
        const strongerNoKw = await seed(db, "no keyword here either", stronger)
        const repo = new Repository(db, fakeEmbedder({ "stoic gardening": vA }))

        const ids = (await repo.search("stoic gardening", await new ClipDao(db).allWithBook()))
            .map((h) => h.clip.clip.id)

        expect(ids).toEqual([strongerNoKw, tiedWithKw, tiedNoKw])
    })
})
