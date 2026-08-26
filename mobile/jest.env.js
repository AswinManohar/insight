const NodeEnvironment = require('jest-environment-node').default

/**
 * Jest runs each suite inside a `vm` context with its own realm, so `Float32Array` in a test is
 * a DIFFERENT constructor from the one onnxruntime's native addon builds its output tensors
 * with. onnxruntime-common validates with `instanceof`, so every real-model call fails with
 * "A float32 tensor's data must be type of function Float32Array()".
 *
 * Injecting Node's own typed-array constructors into the test realm makes the two agree. Only
 * the array types that cross the ORT boundary are patched; everything else keeps Jest's
 * defaults so unrelated realm behaviour is untouched.
 */
class OrtFriendlyEnvironment extends NodeEnvironment {
    constructor(config, context) {
        super(config, context)
        for (const ctor of [
            ArrayBuffer,
            Float32Array,
            Float64Array,
            Int8Array,
            Uint8Array,
            Int16Array,
            Uint16Array,
            Int32Array,
            Uint32Array,
            BigInt64Array,
            BigUint64Array,
        ]) {
            this.global[ctor.name] = ctor
        }
    }
}

module.exports = OrtFriendlyEnvironment
