/**
 * Pure-logic tests only: selection, vectors, prompts, heuristics and (later) the DAOs
 * all run in plain Node with no React Native transform. Keeping this logic testable
 * off-device is a hard requirement inherited from the Kotlin app.
 */
module.exports = {
    testEnvironment: '<rootDir>/jest.env.js',
    roots: ['<rootDir>/src'],
    testMatch: ['**/__tests__/**/*.test.ts'],
    transform: {
        '^.+\\.tsx?$': ['ts-jest', { tsconfig: { module: 'commonjs' } }],
    },
};
