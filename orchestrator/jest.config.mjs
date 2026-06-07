// ESM + ts-jest. Run with: node --experimental-vm-modules node_modules/jest/bin/jest.js
// (wired into the "test" npm script). Kept as .mjs so Jest needn't load ts-node.
/** @type {import('jest').Config} */
export default {
  preset: 'ts-jest/presets/default-esm',
  testEnvironment: 'node',
  extensionsToTreatAsEsm: ['.ts'],
  roots: ['<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.test.ts'],
  // NodeNext source imports carry explicit ".js" extensions; strip them so
  // ts-jest resolves the corresponding ".ts" file.
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  transform: {
    '^.+\\.ts$': ['ts-jest', { useESM: true, tsconfig: 'tsconfig.json' }],
  },
  clearMocks: true,
};
