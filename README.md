# dotrules

Set up AI coding agents (Claude Code, Codex CLI, Gemini CLI, Cursor, GitHub Copilot, Devin Desktop (formerly Windsurf)) with **short rules they actually follow**, **guardrails for what must never happen**, and a **clear view of what each agent loads**. Everything can be undone.

![dotrules demo: context, doctor and adopt in a messy repo](https://raw.githubusercontent.com/subtlegrain/dotrules/main/docs/dotrules-demo.gif)

```bash
npx @subtlegrain/dotrules            # interactive wizard
npm i -g @subtlegrain/dotrules       # or install once, then just run: dotrules
```

## Why

| You've hit this | dotrules does this |
|---|---|
| "My agent ignores my rules." | Writes rule files under 80 lines with the **real** commands for your repo (`pnpm lint`, `uv run pytest`, …). `doctor` flags bloat, vague rules ("write clean code") and duplicates. |
| "I said never read `.env`… it read `.env`." | **Guardrails, not hopes.** It also blocks the read in each tool's own settings (Claude `permissions.deny`, `.cursorignore`, `.geminiignore`), and tells you which tools can only be *asked*. |
| "I don't know what my agent actually sees." | `dotrules context` shows every file each agent loads, in order, with imports and a token estimate. |
| "CLAUDE.md, .cursorrules and Copilot instructions all disagree." | `dotrules adopt` merges them into one `AGENTS.md`, removes duplicates, flags contradictions, and turns the old files into thin pointers (with `.bak` backups). |
| "My files drifted apart." | `AGENTS.md` is the single source; tool files only point to it. `dotrules sync --check` fails CI on drift. |
| "The rules say `npm test`, but we use pnpm." | `doctor` catches commands that use the wrong package manager or call scripts that don't exist. |
| "I don't want AI files in this client repo." | **Stealth mode** lists every AI file in `.git/info/exclude`: nothing shows in `git status`. |
| "I'm scared to run a tool on my repo." | `--dry-run` previews everything. Existing files are never overwritten without asking (diff preview, `.bak` backup). `dotrules undo` reverts. |

## Commands

Run each as `npx @subtlegrain/dotrules <command>`, or as `dotrules <command>` after a global install.

| Command | What it does |
|---|---|
| `dotrules` / `init` | Wizard: scope (project, global, stealth) → agents → workflow preset → token hygiene → git/attribution/`gh`. |
| `dotrules adopt` | Merge your existing rule files into `AGENTS.md` + bridges. |
| `dotrules context` | Context X-ray: which files each agent loads, and what they cost every session. |
| `dotrules doctor` | Pass/warn/fail audit of rule files, wiring, git safety and `git`/`gh` readiness. Exits 1 on any fail. |
| `dotrules sync [--check]` | Re-point tool files at `AGENTS.md`. With `--check`, exits 1 on drift (CI). `--install-hook` adds a pre-commit check. |
| `dotrules undo` | Revert the last run. Files you edited since are left alone. |
| `dotrules explain [topic]` | Plain-English guide: what each file does, where it lives, when it loads, common traps. |

Non-interactive: `npx @subtlegrain/dotrules --yes --preset shipping --agents claude,codex,cursor [--scope stealth] [--hide-attribution] [--private] [--dry-run]`.
In `--yes` mode, existing files are skipped unless you pass `--force`, which makes a `.bak` backup and then overwrites.

## What gets written (2+ agents, project scope)

```
AGENTS.md                         shared rules: detected commands, preset, hygiene, git
CLAUDE.md                         @AGENTS.md + Claude-only rules
.gemini/settings.json             { "context": { "fileName": "AGENTS.md" } }
.cursor/rules/project.mdc         alwaysApply: true → @AGENTS.md
.github/copilot-instructions.md   points at AGENTS.md
.devin/rules/project.md           trigger: always_on → AGENTS.md (Devin Desktop, formerly Windsurf)
.claude/settings.json             permissions.deny for .env / secrets (guardrail)
.claude/settings.local.json       attribution off (optional, excluded from git)
.claude/checklist.md              local progress checklist (optional, excluded from git)
```

JSON and ignore files are **merged**: your existing keys and lines are kept.

## Presets

- **Shipping / Solo Founder:** a 3–5 bullet plan before editing, surgical edits only, 1 review round (P0/P1 only), plain English first, 3-line closing summary.
- **Learning / Mentor:** concepts explained in 2–3 lines before coding, small steps, `TODO(you):` challenges, a check-in question after each step. It explicitly overrides a global closing-summary rule.
- **Team / Strict Production:** a branch per feature, Conventional Commits, lint + typecheck + tests before "done", PR template discipline.

## Development

```bash
pnpm install
pnpm build      # dist/cli.js (single ESM file, Node 20+)
pnpm test       # builds, then runs vitest
```

Runtime dependencies: `@clack/prompts`, `picocolors`.

## License

MIT
