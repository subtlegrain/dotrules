#!/bin/sh
# Builds the throwaway repo used by docs/demo.tape (a messy CLAUDE.md, AGENTS.md, .cursorrules and .env).
set -e
rm -rf /tmp/demo-repo /tmp/demo-home && mkdir -p /tmp/demo-repo /tmp/demo-home/.claude
cd /tmp/demo-repo && git init -q
printf '{\n  "name": "acme-web",\n  "packageManager": "pnpm@10.0.0",\n  "scripts": { "build": "next build", "lint": "eslint .", "test": "vitest run" }\n}\n' > package.json
touch pnpm-lock.yaml
printf '# Acme web\n\n## Style\n- Use TypeScript strict mode\n- Prefer named exports\n- Write clean code\n\n## Testing\n- Run `npm test` before committing\n' > CLAUDE.md
printf '# Agent rules\n- Use TypeScript strict mode\n- Run `pnpm test` before saying done\n' > AGENTS.md
printf '## Style\n- Use TypeScript strict mode.\n- Never use named exports\n' > .cursorrules
echo "STRIPE_KEY=sk_test_placeholder" > .env
printf -- '- Be concise. Explain the plan before editing.\n' > /tmp/demo-home/.claude/CLAUDE.md
