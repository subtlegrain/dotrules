import { describe, expect, it } from "vitest";
import { detectStack, verifyChain } from "../src/detect.js";
import { tmp } from "./helpers.js";

describe("detectStack", () => {
  it("pnpm: uses lockfile, real scripts and flags slow suites", () => {
    const s = detectStack(tmp({ "package.json": JSON.stringify({ scripts: { build: "tsup", lint: "eslint .", "type-check": "tsc", test: "vitest", "test:e2e": "playwright test" } }), "pnpm-lock.yaml": "" }));
    expect(s.packageManager).toBe("pnpm");
    expect(s.commands).toMatchObject({ install: "pnpm install", build: "pnpm build", lint: "pnpm lint", typecheck: "pnpm type-check", test: "pnpm test", slow: ["pnpm test:e2e"] });
    expect(verifyChain(s.commands)).toBe("pnpm lint && pnpm type-check && pnpm build && pnpm test");
  });

  it("npm: uses `npm run x` and `npm test`; packageManager field wins over lockfiles", () => {
    expect(detectStack(tmp({ "package.json": JSON.stringify({ scripts: { lint: "x", test: "y" } }), "package-lock.json": "" })).commands).toMatchObject({ lint: "npm run lint", test: "npm test" });
    expect(detectStack(tmp({ "package.json": JSON.stringify({ packageManager: "yarn@4.0.0", scripts: { test: "y" } }), "pnpm-lock.yaml": "" })).commands.test).toBe("yarn test");
  });

  it("missing scripts are not invented", () => {
    const s = detectStack(tmp({ "package.json": "{}" }));
    expect(s.commands.test).toBeUndefined();
    expect(s.commands.lint).toBeUndefined();
  });

  it("python + uv: ruff and pytest through uv run", () => {
    const s = detectStack(tmp({ "pyproject.toml": '[dependency-groups]\ndev = ["pytest", "ruff", "mypy"]\n', "uv.lock": "" }));
    expect(s.labels).toEqual(["Python (uv)"]);
    expect(verifyChain(s.commands)).toBe("uv run ruff check . && uv run mypy . && uv run pytest -q");
  });

  it("rust and go", () => {
    expect(detectStack(tmp({ "Cargo.toml": "" })).commands.test).toBe("cargo test");
    expect(detectStack(tmp({ "go.mod": "module x" })).commands).toMatchObject({ build: "go build ./...", test: "go test ./..." });
  });

  it("empty dir: nothing detected, never throws", () => {
    expect(detectStack(tmp()).labels).toEqual([]);
  });
});
