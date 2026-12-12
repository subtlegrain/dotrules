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
| `dotrules` / `init` | Wizard: scope (project, global, stealth) → agents (+ multi-agent workflow) → working style → token hygiene → git/attribution/`gh`. |
| `dotrules prompt` | Print a ready-to-paste setup interview for your AI agent: it asks you 3–4 questions, then runs `init` for you. No API keys. |
| `dotrules adopt` | Merge your existing rule files into `AGENTS.md` + bridges. |
| `dotrules context` | Context X-ray: which files each agent loads, and what they cost every session. |
| `dotrules doctor` | Pass/warn/fail audit of rule files, wiring, git safety and `git`/`gh` readiness. Exits 1 on any fail. |
| `dotrules sync [--check]` | Re-point tool files at `AGENTS.md`. With `--check`, exits 1 on drift (CI). `--install-hook` adds a pre-commit check. |
| `dotrules undo` | Revert the last run. Files you edited since are left alone. |
| `dotrules explain [topic]` | Plain-English guide: what each file does, where it lives, when it loads, common traps. |

Non-interactive: `npx @subtlegrain/dotrules --yes --preset shipping --agents claude,codex,cursor [--code …] [--review …] [--ask …] [--workflow roles] [--scope stealth] [--hide-attribution] [--private] [--dry-run]`.
In `--yes` mode, existing files are skipped unless you pass `--force`, which makes a `.bak` backup and then overwrites.

## What gets written (2+ agents, project scope)

```
AGENTS.md                         shared rules: detected commands, working style, (handoff), hygiene, git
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

## Working style

Three plain-English choices decide how the agent works. Pick a preset as a starting point, then customize any of them (the wizard asks; "Customize" defaults to No), or set them with flags:

| Flag | Values |
|---|---|
| `--code` | `surgical` minimal diffs · `balanced` focused, small cleanups OK · `explore` prototype speed, shortcuts marked `TODO:` |
| `--review` | `gate` 1 round, P0/P1 only · `strict` tests + lint + branches + Conventional Commits + PRs · `light` fastest check, flag risks |
| `--ask` | `upfront` plan first, wait for "yes" · `blocked` assume and keep going · `checkin` explain, small step, then a question |
| `--workflow` | `independent` same rules for all agents · `roles` builder/reviewer handoff notes, no undoing each other's work (2+ agents) |

| Preset | `--code` | `--review` | `--ask` |
|---|---|---|---|
| `shipping` (Solo Founder) | surgical | gate | upfront |
| `learning` (Mentor) | balanced | light | checkin |
| `production` (Team) | balanced | strict | blocked |

`checkin` and `blocked` add a one-line override, so `doctor` won't flag a conflict with global plan-first or closing-summary rules.

## Let your agent set it up (no API keys)

```bash
npx @subtlegrain/dotrules prompt | pbcopy                   # works in all 6 agents
npx @subtlegrain/dotrules prompt --agent claude | pbcopy    # or tailor: claude|codex|gemini|cursor|copilot|devin
```

Paste it into your agent. It asks 3–4 plain-English questions, checks your repo's real conventions, previews `init --dry-run` with the exact valid flags, writes only after you say yes, and finishes with `doctor`. dotrules makes no network calls.

## Development

```bash
pnpm install
pnpm build      # dist/cli.js (single ESM file, Node 20+)
pnpm test       # builds, then runs vitest
```

Runtime dependencies: `@clack/prompts`, `picocolors`.

## License

MIT
