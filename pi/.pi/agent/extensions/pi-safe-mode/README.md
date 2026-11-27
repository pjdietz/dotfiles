# pi-safe-mode

A small, toggleable safety switch: while safe mode is on, pi can read but not write or run destructive commands.

## Toggle

- **Tab** in the prompt
- `ctrl+alt+s`
- `/safe`
- Start a session in safe mode with `pi --safe`

The state is saved in the session and restored when you resume it.

## Rebinding

The toggle keys live in the same file as pi's built-ins, under the extension's own id:

```json
"pi-safe-mode.toggle": ["tab", "ctrl+alt+s"]
```

A single string also works. `[]` disables the shortcut. Pi ignores the id itself (it is not one of its actions); the extension reads it at load, so run `/reload` after editing. Omit the id to keep the defaults above.

## What is allowed

Read-only tools (`read`, `grep`, `find`, `ls`, plus read-only lens/web-search tools) and bash commands that are provably read-only: `ls`, `cat`, `grep`, `rg`, `find`, `git status/log/diff/show/...`, and similar. Tools that declare `annotations.readOnlyHint` are allowed too.

Everything else is blocked, including `write`, `edit`, package managers, `git commit/push/checkout`, output redirection, command substitution, and unknown custom tools. Bash commands typed directly with `!` are checked the same way.

The allowlist lives in `read-only.ts`; add your own read-only commands there. Tools you want available in safe mode go in `READ_ONLY_TOOLS` in `index.ts`.

## Notes

- Safe mode hides non-read-only tools from the model for the session and blocks them at call time as a second line of defense.
- The model is told safe mode is active, so it should ask before attempting a change instead of retrying blocked calls.
- The toggle is registered as an extension shortcut, so it survives editor replacements such as pi-vim and pi-open-tui.
- This is a safety net, not a sandbox: it is heuristic and runs with your normal permissions. Use OS-level sandboxing if you need a real boundary.
