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

| How | Example |
| --- | --- |
| Default | 5 columns per side |
| CLI flag | `pi --padding 16` |
| Env | `PI_CONTENT_PADDING=16 pi` |
| At runtime | `/padding 16`, `/padding`, `/padding off` |

Padding shrinks before the content column does: it is capped so at least
`MIN_CONTENT_COLUMNS` (40) columns stay usable. With the default, each side
gets 5 columns at widths of 50 or more, 2 at 44, and 0 at 40 or less.

## How it works

Both TUI modes are handled at the frame level, which is the only place that
covers every component (header, transcript, widgets, editor, footer, borders).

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
  `layoutRoot`, the `@earendil-works/pi-tui/layout-node` protocol). A pi-tui
  release can break it; the failure mode is "no padding" or a crash in the render
  loop, both visible immediately.
- **Inline images** keep working (the escape sequence is merely shifted) but an
  image wider than the content column can be cropped by the frame width.
- Selection copy includes the leading gutter spaces in fullscreen selection
  output, and scrollback lines in regular mode start with the gutter.
