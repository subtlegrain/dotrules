# Records docs/dotrules-demo.gif. Needs: brew install vhs, and the demo repo from docs/demo-setup.sh.
Output docs/dotrules-demo.gif
Set Shell "bash"
Set FontSize 14
Set Width 1100
Set Height 760
Set Padding 20
Set Theme "Catppuccin Mocha"
Set TypingSpeed 25ms

Hide
Type "cd /tmp/demo-repo && export DOTRULES_HOME=/tmp/demo-home PS1='$ ' && clear"
Enter
Show

# 1. Context X-ray: what each agent loads, in order, with token cost
Type "npx @subtlegrain/dotrules context"
Enter
Sleep 3.5s

# 2. Doctor: shadowed AGENTS.md, stale npm command, .env gap
Ctrl+L
Type "npx @subtlegrain/dotrules doctor"
Enter
Sleep 4s

# 3. Adopt (dry run): messy rule files -> one AGENTS.md + thin bridges, nothing written
Ctrl+L
Type "npx @subtlegrain/dotrules adopt --dry-run"
Enter
Sleep 4.5s
