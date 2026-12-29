// Integration tests against PostgreSQL: docker compose -f compose.test.yml up -d --wait
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/src"],
  testMatch: ["**/*.db.test.ts"],
  globalSetup: "<rootDir>/test-support/dbSetup.js",
  setupFiles: ["<rootDir>/test-support/dbEnv.js"],
  transform: {
    "^.+\\.[tj]sx?$": ["ts-jest", { tsconfig: "<rootDir>/tsconfig.spec.json" }],
  },
  // @variamosple/variamos-security loads jose (ESM) via require()
  transformIgnorePatterns: ["/node_modules/(?!jose/)", "<rootDir>/test-support/"],
  clearMocks: true,
};
