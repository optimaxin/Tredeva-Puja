import { defineConfig } from "vitest/config";

// Only the pure modules in src/lib are unit tested; screens need a device (see DEVICE_TESTS.md).
export default defineConfig({ test: { include: ["src/lib/**/*.test.ts"], environment: "node" } });
