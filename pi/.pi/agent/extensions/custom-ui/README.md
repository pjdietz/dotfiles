# custom-ui

Horizontal gutters for Pi's whole UI, a poor man's "no neck pain".

Pi always renders to the full terminal width. This extension insets every frame
by N columns on both sides, so the transcript, editor, footer, and borders sit
in a centred column instead of spanning a maximised window.

```text
┌─────────────────────── terminal ───────────────────────┐
│          ┌───────── pi content ─────────┐              │
│          │ > prompt                       │              │
│          │ assistant text, tool output    │              │
│          │ ─────────────────────────────  │              │
│          └────────────────────────────────┘              │
└─────────────────────────────────────────────────────────┘
```

## Configure

Edit `~/.pi/agent/custom-ui.json` (or `custom-ui.json` in your Pi agent directory)
and run `/reload`. The dotfiles config is:

```json
{
  "gutterPadding": 5,
  "boxPadding": 3,
  "promptStyle": "panel"
}
```

- `gutterPadding` (0–40) is the outer gutter on each side. It shrinks on narrow
  terminals to leave at least 40 columns for content when possible. Override it
  with `pi --padding 16`, `PI_CONTENT_PADDING=16 pi`, or `/padding 16` for the
  current session. `/padding` shows the setting; `/padding off` disables it.
- `boxPadding` (1–3) is the background-colored inset on each side of tool output
  and sent prompts. It does not change the boxes’ outer width. Pi’s **Output
  padding** must be `1`; setting it to `0` disables the inset.
  `PI_TOOL_BOX_PADDING` remains a launch-time override for both kinds of box.
- `promptStyle: "panel"` gives the input composer a themed background and a
  left accent bar instead of horizontal rules. It keeps the existing editor,
  including `pi-vim` when active. Use `"default"` to restore Pi’s original style.

Without a config file, the defaults are 5 for outer gutters, 2 for boxes, and
Pi’s original prompt style.

## How it works

The outer gutters are handled at the frame level in both TUI modes.
Box padding is applied separately while Pi builds tool rows and sent prompts.

- **Fullscreen** (`TuiAltScreen`): `doRender` is wrapped. For the duration of a
  frame the layout root is replaced by an `HStack` of `[pad][root][pad]`, then
  restored. Going through the layout engine keeps scroll regions, the scrollbar,
  mouse hit-testing and selection rectangles consistent with the offset, because
  they all read `rect.x`.
- **Regular / inline mode** (`TuiMainScreen`): `render` is wrapped to render the
  tree at `width - 2 * pad` and prefix each line with the gutter. Leading OSC 133
  prompt-zone markers are dropped first, exactly as the main screen does after
  rendering, so they cannot end up in the middle of a line.

Padding is read on every frame, so `/padding` takes effect immediately and
terminal resizes are followed without rebuilding anything.

## Known limitations

- **Overlays are not inset.** Dialogs and pickers (`/model`, permission prompts,
  autocomplete) are composited at full terminal width, so they can look wider than
  the text behind them. Fixing that means patching the overlay compositor too.
- **Relies on internal APIs** (`TuiAltScreen.doRender`, `TuiMainScreen.render`,
  `layoutRoot`, `ToolExecutionComponent.updateDisplay`, and
  `UserMessageComponent.rebuild`, and the editor’s rendered row count). A Pi
  update can break these hooks.
- **Inline images** keep working (the escape sequence is merely shifted) but an
  image wider than the content column can be cropped by the frame width.
- Selection copy includes the leading gutter spaces in fullscreen selection
  output, and scrollback lines in regular mode start with the gutter.
