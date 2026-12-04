import { defineConfig } from "vitest/config";

// Pure view-model/logic tests only (src/lib). Screens need a device or simulator and are not unit-tested here.
export default defineConfig({ test: { include: ["src/**/*.test.ts"], environment: "node" } });
