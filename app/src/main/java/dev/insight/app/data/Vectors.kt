package dev.insight.app.data

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.sqrt

/** Small, dependency-free vector helpers used by semantic search and clustering. */
object Vectors {
    fun toBytes(v: FloatArray): ByteArray {
        val bb = ByteBuffer.allocate(v.size * 4).order(ByteOrder.LITTLE_ENDIAN)
        v.forEach { bb.putFloat(it) }
        return bb.array()
    }

    fun fromBytes(b: ByteArray): FloatArray {
        val bb = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN)
        return FloatArray(b.size / 4) { bb.getFloat() }
    }

    fun normalize(v: FloatArray): FloatArray {
        var s = 0f
        for (x in v) s += x * x
        val n = sqrt(s)
        return if (n < 1e-8f) v else FloatArray(v.size) { v[it] / n }
    }

    /** Cosine similarity; inputs are expected to be L2-normalised, so this is a dot product. */
    fun cosine(a: FloatArray, b: FloatArray): Float {
        if (a.size != b.size) return 0f
        var s = 0f
        for (i in a.indices) s += a[i] * b[i]
        return s
    }

    fun mean(vs: List<FloatArray>): FloatArray {
        val out = FloatArray(vs.first().size)
        for (v in vs) for (i in out.indices) out[i] += v[i]
        for (i in out.indices) out[i] /= vs.size
        return normalize(out)
    }

    /**
     * Greedy single-pass clustering: each item joins the first cluster whose centroid is
     * at least [threshold] similar, else starts a new one. Good enough for "group similar saves".
     */
    fun cluster(items: List<Pair<Long, FloatArray>>, threshold: Float): List<List<Long>> {
        val centroids = ArrayList<FloatArray>()
        val members = ArrayList<MutableList<FloatArray>>()
        val ids = ArrayList<MutableList<Long>>()
        for ((id, v) in items) {
            var best = -1
            var bestSim = threshold
            for (c in centroids.indices) {
                val s = cosine(centroids[c], v)
                if (s >= bestSim) { bestSim = s; best = c }
            }
            if (best == -1) {
                centroids += v; members += mutableListOf(v); ids += mutableListOf(id)
            } else {
                members[best] += v; ids[best] += id
                centroids[best] = mean(members[best])
            }
        }
        return ids.sortedByDescending { it.size }
    }
}
