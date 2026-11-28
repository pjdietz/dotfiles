# pi-command-shortcuts

Maps keys to slash commands from `<agent-dir>/command-shortcuts.json` (next to
`keybindings.json`). Extension commands, prompt templates, and skills all work.

## Config

```json
{
  "/safe": ["ctrl+alt+p"],
  "/review": ["ctrl+alt+r", "alt+r"]
}
```

- Keys are slash commands; a command may include arguments (`"/review staged changes"`).
- Values are one key or a list of keys, using the same syntax as `keybindings.json`
  (`/hotkeys` lists the active bindings).
- `[]` (or an empty string) disables a mapping.
- The first command to claim a key wins; later duplicates are skipped with a warning.
- Invalid entries — non-slash keys, malformed JSON, commands pi cannot dispatch — surface
  as a warning on session start rather than failing silently.

Run `/reload` after editing; the file is read once at extension load.

## Behavior

- **Extension commands** (`/safe`, commands added by other extensions) run immediately,
  including while the agent is streaming.
- **Prompt templates and skills** (`/review`, `/skill:…`) run now when the agent is idle.
  While streaming they are queued as a follow-up, and a status message says so.
- **Built-in pi commands** (`/new`, `/model`, `/tree`, …) are not dispatchable this way —
  pi does not run them for programmatically sent text. Map their `app.*` actions in
  `keybindings.json` instead.

## Notes

- Don't map keys pi binds itself (for example `tab` or `ctrl+p`) unless you accept that
  the extension shortcut shadows the built-in one.
- Bindings registered by other extensions with the same key lose; pi reports the conflict
  as an extension diagnostic.
