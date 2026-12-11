import { defineConfig } from "vitest/config";

// Only the pure modules in src/lib are unit tested; screens need a device.
export default defineConfig({ test: { include: ["src/lib/**/*.test.ts"], environment: "node" } });
