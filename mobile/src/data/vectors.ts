/** Small, dependency-free vector helpers used by semantic search and clustering. */

export function toBytes(v: Float32Array): Uint8Array {
    const buf = new ArrayBuffer(v.length * 4)
    const view = new DataView(buf)
    for (let i = 0; i < v.length; i++) {
        view.setFloat32(i * 4, v[i], true)
    }
    return new Uint8Array(buf)
}

export function fromBytes(b: Uint8Array): Float32Array {
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
    const out = new Float32Array(Math.floor(b.length / 4))
    for (let i = 0; i < out.length; i++) {
        out[i] = view.getFloat32(i * 4, true)
    }
    return out
}

export function normalize(v: Float32Array): Float32Array {
    let s = 0
    for (const x of v) s += x * x
    const n = Math.sqrt(s)
    if (n < 1e-8) return v
    const out = new Float32Array(v.length)
    for (let i = 0; i < v.length; i++) out[i] = v[i] / n
    return out
}

/** Cosine similarity; inputs are expected to be L2-normalised, so this is a dot product. */
export function cosine(a: Float32Array, b: Float32Array): number {
    if (a.length !== b.length) return 0
    let s = 0
    for (let i = 0; i < a.length; i++) s += a[i] * b[i]
    return s
}

export function mean(vs: Float32Array[]): Float32Array {
    const out = new Float32Array(vs[0].length)
    for (const v of vs) {
        for (let i = 0; i < out.length; i++) out[i] += v[i]
    }
    for (let i = 0; i < out.length; i++) out[i] /= vs.length
    return normalize(out)
}

/**
 * Greedy single-pass clustering: each item joins the first cluster whose centroid is
 * at least `threshold` similar, else starts a new one. Good enough for "group similar saves".
 */
export function cluster(
    items: Array<[number, Float32Array]>,
    threshold: number,
): number[][] {
    const centroids: Float32Array[] = []
    const members: Float32Array[][] = []
    const ids: number[][] = []
    for (const [id, v] of items) {
        let best = -1
        let bestSim = threshold
        for (let c = 0; c < centroids.length; c++) {
            const s = cosine(centroids[c], v)
            if (s >= bestSim) {
                bestSim = s
                best = c
            }
        }
        if (best === -1) {
            centroids.push(v)
            members.push([v])
            ids.push([id])
        } else {
            members[best].push(v)
            ids[best].push(id)
            centroids[best] = mean(members[best])
        }
    }
    return ids.slice().sort((a, b) => b.length - a.length)
}
