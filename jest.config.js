module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/src"],
  testMatch: ["**/*.test.ts"],
  // *.db.test.ts need PostgreSQL: npm run test:db
  testPathIgnorePatterns: ["\\.db\\.test\\.ts$"],
  transform: {
    "^.+\\.[tj]sx?$": ["ts-jest", { tsconfig: "<rootDir>/tsconfig.spec.json" }],
  },
  // @variamosple/variamos-security loads jose (ESM) via require()
  transformIgnorePatterns: ["/node_modules/(?!jose/)"],
  clearMocks: true,
};
