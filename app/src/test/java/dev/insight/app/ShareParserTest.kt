package dev.insight.app

import dev.insight.app.share.ShareParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ShareParserTest {
    @Test fun `tweet share with url`() {
        val c = ShareParser.parse(
            "The best writing is rewriting. https://x.com/paulg/status/1234567890", null, "X")
        assertEquals("The best writing is rewriting.", c.text)
        assertEquals("https://x.com/paulg/status/1234567890", c.url)
        assertEquals("tweet", c.sourceKind)
        assertEquals("X", c.sourceTitle)
        assertEquals("@paulg", c.sourceAuthor)
    }

    @Test fun `twitter_com also recognised`() {
        val c = ShareParser.parse("hi https://twitter.com/naval/status/99", null, null)
        assertEquals("tweet", c.sourceKind); assertEquals("@naval", c.sourceAuthor)
    }

    @Test fun `substack share with subject`() {
        val c = ShareParser.parse(
            "Sleep is weird. https://astralcodexten.substack.com/p/why-we-sleep-badly",
            "Why We Sleep Badly", null)
        assertEquals("article", c.sourceKind)
        assertEquals("Why We Sleep Badly", c.sourceTitle)
        assertEquals("astralcodexten", c.sourceAuthor)
        assertEquals("Sleep is weird.", c.text)
    }

    @Test fun `substack without subject uses deslugged path`() {
        val c = ShareParser.parse("x https://foo.substack.com/p/why-we-sleep-badly", null, null)
        assertEquals("Why we sleep badly", c.sourceTitle)
    }

    @Test fun `generic url uses domain`() {
        val c = ShareParser.parse("quote here https://www.example.com/a/b?utm=1", null, "Chrome")
        assertEquals("web", c.sourceKind)
        assertEquals("example.com", c.sourceTitle)
        assertEquals("quote here", c.text)
    }

    @Test fun `no url falls back to sender app`() {
        val c = ShareParser.parse("selected words only", null, "X")
        assertEquals("app", c.sourceKind); assertEquals("X", c.sourceTitle)
        assertNull(c.url); assertEquals("", c.sourceAuthor)
    }

    @Test fun `no url no sender is Clipping`() {
        val c = ShareParser.parse("pasted", null, null)
        assertEquals("app", c.sourceKind); assertEquals("Clipping", c.sourceTitle)
    }

    @Test fun `kindle read-more tail stripped`() {
        val c = ShareParser.parse(
            "\"A great line.\"\n\nRead more at location 1234 https://a.co/xyz", null, "Kindle")
        assertEquals("\"A great line.\"", c.text)
    }

    @Test fun `null text yields empty text`() {
        val c = ShareParser.parse(null, "Title", "Chrome")
        assertEquals("", c.text)
    }

    @Test fun `many blank lines parse quickly`() {
        // Guards against catastrophic backtracking in the TAIL regex (\n+ \s* ambiguity).
        val payload = "quote" + "\n".repeat(3000) + "not read more"
        val start = System.nanoTime()
        ShareParser.parse(payload, null, null)
        val elapsedMs = (System.nanoTime() - start) / 1_000_000
        org.junit.Assert.assertTrue("parse took ${elapsedMs}ms, expected well under 2000ms", elapsedMs < 2000)
    }
}
