---
description: Audit the OEE Tool codebase across UX, security, and performance via the oee-auditor subagent
argument-hint: "[focus area: ux | security | performance | all]"
allowed-tools: Agent, Read
---

Invoke the **oee-auditor** subagent to audit this Flask + SQLite OEE Tool codebase.

Focus area requested by the user: `$ARGUMENTS`

Instructions:
- If `$ARGUMENTS` is empty or `all`, run the full three-dimensional audit (UX + security + performance).
- If `$ARGUMENTS` is `ux`, `security`, or `performance`, tell the subagent to deep-dive that single dimension and only briefly cover the other two.
- Pass the focus area into the subagent prompt explicitly so it knows what to weight.
- After the subagent returns, surface its full Markdown report to the user verbatim — do not summarize away the findings or drop the file:line citations.
- If the subagent reports zero Critical/High issues, say so plainly at the top of your reply rather than burying the lede.

Use the Agent tool with `subagent_type: "oee-auditor"`.
