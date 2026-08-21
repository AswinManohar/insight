package dev.insight.app

import dev.insight.app.data.SourceEntity
import dev.insight.app.data.matchesSource
import dev.insight.app.data.titleMatches
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RepositoryMatchingTest {
    @Test fun `tweets with different authors do not match`() {
        val existing = SourceEntity(kind = "tweet", title = "X", author = "@paulg")
        assertFalse(matchesSource(existing, "tweet", "X", "@naval"))
    }

    @Test fun `tweets with same author match case-insensitively`() {
        val existing = SourceEntity(kind = "tweet", title = "X", author = "@paulg")
        assertTrue(matchesSource(existing, "tweet", "X", "@PaulG"))
    }

    @Test fun `blank author falls back to title matching for non-book kinds`() {
        val existing = SourceEntity(kind = "web", title = "example.com", author = "")
        assertTrue(matchesSource(existing, "web", "example.com", ""))
        assertFalse(matchesSource(existing, "web", "other.com", ""))
    }

    @Test fun `book kind uses title matching regardless of author`() {
        val existing = SourceEntity(kind = "book", title = "Meditations", author = "Marcus Aurelius")
        assertTrue(matchesSource(existing, "book", "The Meditations", "someone else"))
        assertFalse(matchesSource(existing, "book", "A Different Book", "Marcus Aurelius"))
    }

    @Test fun `titleMatches is substring and normalization tolerant`() {
        assertTrue(titleMatches("The Meditations", "meditations"))
        assertFalse(titleMatches("Meditations", "Ulysses"))
    }
}
