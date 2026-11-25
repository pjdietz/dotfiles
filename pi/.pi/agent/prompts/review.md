---
description: Review the branch against a base ref with a context-free reviewer
argument-hint: "[base-ref: main] [goal]"
---
Call the `subagent` tool once in single-agent mode with these exact parameters:

- `agent`: `git-reviewer`
- `options.context`: `fresh`
- `async`: false

Base ref: ${1:-main}

Goal from me: ${@:2}

Pass the task block below verbatim, substituting `<BASE>` with the base ref above and `<GOAL>` with the goal above. Do not add anything else: no summary of our conversation, no rationale I did not type, no framing of your own. The reviewer must not receive reasoning that did not come from me or from the commits.

```text
Review the current branch against <BASE>.

1. `git log -1 --format=%H%n%s <BASE>` to confirm the ref resolves and record the commit being compared against. If it does not resolve, stop and report that instead of reviewing anything.
2. `git log --format=fuller <BASE>..HEAD` to read what the commits claim.
3. `git diff <BASE>...HEAD` for the committed change set.
4. `git status --short` and `git diff HEAD` for any uncommitted work, kept separate from the committed range.
5. Read the changed files where the diff needs surrounding context.

Stated goal from the author: <GOAL>

If that goal line is populated, it is the authoritative intent: judge whether the diff achieves it and flag scope the goal does not cover. If it is empty, recover intent from the commits alone. Do not assume a rationale that is neither stated nor in the commits.

Report P0/P1/P2 findings with path:line evidence and the smallest fix, then a merge verdict.
```

Report the reviewer's findings back to me unchanged. Do not soften, filter, or pre-emptively fix anything.
