import { readFileSync } from "node:fs";
import { defineConfig } from "tsup";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));

export default defineConfig({
  entry: { cli: "src/cli.ts" },
  format: ["esm"],
  target: "node20",
  platform: "node",
  clean: true,
  minify: false,
  banner: { js: "#!/usr/bin/env node" },
  // --version always matches the published package.json.
  define: { __VERSION__: JSON.stringify(version) },
});
