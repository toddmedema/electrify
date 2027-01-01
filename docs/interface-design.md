# Interface design

Guidance for UI work in Electrify, referenced from [AGENTS.md](../AGENTS.md#interface-design).

- Organize each screen around the player's next decision: one clearly dominant action, with
  navigation, account actions, and secondary controls quieter than the game state and choice in
  front of the player.
- In modals and on small screens, place the action buttons below the content they act on.
  Show costs, timing, warnings and errors first. Keep the same reading order in the DOM and
  on screen, and make every action reachable on short screens.
- Follow the established 4 px spacing rhythm, building common gaps and padding from 4, 8, 12, and
  16 px; keep interactive controls at least 40 px high on desktop and 44 px on coarse-pointer
  devices.
- Preserve the palette's semantic roles: electric blue means interaction, red a shortage or harmful
  state, amber warning, and green favorable change. Use the cool neutral surfaces for structure
  instead of introducing decorative colors.
- **Never change the interactive blue.** In-game CTAs, buttons and links use
  `--interactive-blue` (`#629be1`), and the static pages use the same `--brand`.
  Only hover and pressed states may shade it. If contrast is too low, fix the ink or the surface.
  Keep the charcoal, cream and amber home-screen controls from #1106.
- Use the single dark slate interface. Avoid OS-dependent theme branches. Verify text, controls,
  charts and SVGs against their actual painted surfaces, especially at 360 px. Keep the time of
  day and lighting inside the map independent of the interface palette.
- Make dense information readable through hierarchy: clear headings, direct labels, restrained
  dividers, and small tonal steps between page, panel, card, selected, and chart surfaces; prefer
  these to heavy shadows, ornamental decoration, or unnecessary nested cards.
- Reflow by priority instead of shrinking the desktop composition: on phones, show one primary
  pane, abbreviate or collapse secondary controls, allow appropriate rails to scroll, and stack
  actions before they crowd or overflow. Keep charts and critical status legible. Design for a
  minimum viewport width of 360 px and reserve short forms and alternate layouts for widths in
  that supported range.
- Never make color or an icon the only carrier of meaning: pair symbols and state colors with text,
  and distinguish chart series with direct labels, patterns, or line styles as well as color.
  In toasts, use an outlined eye for “Show on map” and “View …” actions. Keep the destination
  in the button’s accessible name and link the visible message to the button as its description
  and tap target. Mark snackbar view actions with `actionPlacement: "view"` instead of inferring
  their appearance from the destination wording. Place text actions first, then the eye, then Close.

## Number display

Use at most two significant digits for measured summaries and estimates. For example,
173 MW reads as 170MW and $52.70 per MWh reads as $53/MWh. Use the same precision
for cards, historical and forecast series, hover text, chart inspection and accessible
names. Use `src/helpers/SummaryFormat.ts` for UI summaries and the forecast helpers in
`src/helpers/Format.tsx` for estimates. Round only
when rendering, after converting units and currency.

Keep the top bar and its status readouts at their existing precision. Preserve exact
dates, durations, discrete counts, ranks and identifiers. Keep enough precision to
distinguish editable values, contract terms, settlements, affordability, limits and
close comparisons. A rounded reading must never imply a goal was met or a larger
offer is valid. Keep the existing conservative rounding for build limits.
