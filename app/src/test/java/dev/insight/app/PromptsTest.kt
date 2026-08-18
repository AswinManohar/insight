package dev.insight.app

import dev.insight.app.ai.Heuristics
import dev.insight.app.ai.Prompts
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PromptsTest {
    @Test fun parsesCleanJson() {
        val a = Prompts.parseAnalysis("""{"title":"Meditations","author":"Marcus Aurelius","confidence":0.9,"chapter":"Book 2","summary":"Begin each day expecting difficulty.","tags":["Stoicism","Anger","self-control"],"kind":"insight"}""")
        assertNotNull(a)
        assertEquals("Meditations", a!!.title)
        assertEquals(0.9, a.confidence, 1e-9)
        assertEquals(listOf("stoicism", "anger", "self-control"), a.tags)
        assertEquals("insight", a.kind)
        assertEquals("llm", a.source)
    }

    @Test fun parsesFencedAndChattyJson() {
        val raw = "Sure! Here you go:\n```json\n{\"title\": \"unknown\", \"author\": \"\", \"confidence\": 0.1, \"tags\": \"art, war\"}\n```\nHope this helps."
        val a = Prompts.parseAnalysis(raw)!!
        assertEquals("", a.title)
        assertEquals(listOf("art", "war"), a.tags)
        assertEquals("quote", a.kind)
    }

    @Test fun rejectsGarbage() { assertNull(Prompts.parseAnalysis("no json here")) }

    @Test fun heuristicsProduceTags() {
        val a = Heuristics.analyze("The obstacle in the path becomes the path. Never forget, within every obstacle is an opportunity to improve our condition.", "CHAPTER 3\nsome page")
        assertTrue(a.tags.contains("obstacle"))
        assertTrue(a.summary.startsWith("The obstacle"))
        assertEquals("CHAPTER 3", a.chapter)
        assertEquals("heuristic", a.source)
    }

    @Test fun titleGuessFromRunningHead() {
        assertEquals("Meditations", Heuristics.titleGuess("MEDITATIONS BOOK TWO\nBegin the morning by saying to thyself.\n37"))
        assertEquals("The Second Mountain", Heuristics.titleGuess("12\nThe Second Mountain\nSome sentence here.\nAnother one."))
        assertEquals("", Heuristics.titleGuess("CHAPTER 3\nA plain sentence that goes on.\nAnd continues here."))
    }

    @Test fun promptContainsPassageAndBooks() {
        val p = Prompts.analyze("hello world", "page ctx", listOf("Meditations — Marcus Aurelius"))
        assertTrue(p.contains("hello world")); assertTrue(p.contains("Meditations")); assertTrue(p.contains("\"kind\""))
    }
}
