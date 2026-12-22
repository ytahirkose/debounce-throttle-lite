// The real-React suite (`react.dom.test.ts`) runs in happy-dom, which requires Node.js >= 20.
// On Node 18 it is skipped; the mock-React suite and the dist smoke test still run there.
const nodeMajor = Number(process.versions.node.split('.')[0]);

module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.ts', '**/?(*.)+(spec|test).ts'],
  testPathIgnorePatterns: ['/node_modules/', ...(nodeMajor < 20 ? ['react\\.dom\\.test\\.ts$'] : [])],
  transform: {
    '^.+\\.ts$': 'ts-jest',
  },
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.d.ts',
    '!src/**/*.test.ts',
    '!src/**/*.spec.ts',
  ],
  // Enforced when run with --coverage (the CI build job does).
  coverageThreshold: {
    global: { statements: 90, branches: 84, functions: 90, lines: 90 },
  },
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'lcov', 'html'],
};
