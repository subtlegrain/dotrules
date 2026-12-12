import { defineConfig } from "vitest/config";

// CLI tests spawn the built binary, which checks git/gh (gh auth status can be slow on the network).
export default defineConfig({ test: { testTimeout: 30_000 } });
