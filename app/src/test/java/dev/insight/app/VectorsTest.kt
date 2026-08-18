package dev.insight.app

import dev.insight.app.data.Vectors
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class VectorsTest {
    @Test fun roundTrip() {
        val v = floatArrayOf(0.1f, -2f, 3.5f)
        assertArrayEquals(v, Vectors.fromBytes(Vectors.toBytes(v)), 0f)
    }

    @Test fun cosineOfNormalised() {
        val a = Vectors.normalize(floatArrayOf(1f, 0f)); val b = Vectors.normalize(floatArrayOf(1f, 1f))
        assertEquals(0.7071f, Vectors.cosine(a, b), 1e-3f)
    }

    @Test fun clustersSimilarItems() {
        val items = listOf(
            1L to Vectors.normalize(floatArrayOf(1f, 0f, 0f)),
            2L to Vectors.normalize(floatArrayOf(0.95f, 0.05f, 0f)),
            3L to Vectors.normalize(floatArrayOf(0f, 1f, 0f)),
            4L to Vectors.normalize(floatArrayOf(0f, 0.9f, 0.1f)),
            5L to Vectors.normalize(floatArrayOf(0f, 0f, 1f)),
        )
        val c = Vectors.cluster(items, 0.8f)
        assertEquals(3, c.size)
        assertEquals(setOf(1L, 2L), c[0].toSet())
        assertEquals(setOf(3L, 4L), c[1].toSet())
    }
}
