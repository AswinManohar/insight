package dev.insight.app

import dev.insight.app.data.folderBoost
import dev.insight.app.data.normalizeFolderName
import dev.insight.app.data.tagFrequencies
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FoldersTest {
    @Test fun `normalizeFolderName trims whitespace`() {
        assertEquals("Stoicism", normalizeFolderName("  Stoicism  "))
    }

    @Test fun `normalizeFolderName rejects blank`() {
        assertNull(normalizeFolderName("   "))
        assertNull(normalizeFolderName(""))
    }

    @Test fun `normalizeFolderName rejects over 40 chars`() {
        val tooLong = "a".repeat(41)
        assertNull(normalizeFolderName(tooLong))
        val ok = "a".repeat(40)
        assertEquals(ok, normalizeFolderName(ok))
    }

    @Test fun `normalizeFolderName keeps case`() {
        assertEquals("StoicPhilosophy", normalizeFolderName("StoicPhilosophy"))
    }

    @Test fun `tagFrequencies counts and orders by count desc then name`() {
        val result = tagFrequencies(listOf("stoicism, wisdom", "Stoicism", "stoicism", "focus"))
        assertEquals(listOf("stoicism" to 3, "focus" to 1, "wisdom" to 1), result)
    }

    @Test fun `tagFrequencies lowercases and drops blanks`() {
        val result = tagFrequencies(listOf("Focus, , FOCUS", ""))
        assertEquals(listOf("focus" to 2), result)
    }

    @Test fun `tagFrequencies orders alphabetically on tie`() {
        val result = tagFrequencies(listOf("zeta", "alpha"))
        assertEquals(listOf("alpha" to 1, "zeta" to 1), result)
    }

    @Test fun `folderBoost is case-insensitive contains either way`() {
        assertTrue(folderBoost("stoicism", listOf("Stoicism 101")))
        assertTrue(folderBoost("Stoicism 101 notes", listOf("stoicism 101")))
        assertFalse(folderBoost("cooking", listOf("Stoicism")))
    }
}
