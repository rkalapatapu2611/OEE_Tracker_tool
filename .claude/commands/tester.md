---
description: Run the full OEE test plan via the tester subagent (pytest + live HTTP + SQLite verification)
argument-hint: "[optional: extra instructions, e.g. 'just run pytest']"
---

Use the `tester` subagent to verify the Digital OEE Tool.

If the user passed extra instructions in $ARGUMENTS, scope the run to that.
Otherwise, run the full 5-step plan from `.claude/agents/tester.md`:

1. Static checks (import the package, py_compile each .py file)
2. Pytest (`pytest -q`)
3. Live HTTP — start Flask in the background, run all six curl cases, kill the server before finishing
4. SQLite verification — read back the rows you POSTed and field-compare
5. Cleanup — remove only your own test rows from `data/oee.db`

Use the venv interpreter at `.venv\Scripts\python.exe`. Use unique session
IDs (e.g. `AGENT1`, `AGENT2`) so you do not collide with existing rows.
Report results in the concise format defined in the agent file.

$ARGUMENTS
