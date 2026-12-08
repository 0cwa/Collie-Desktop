<!-- Copyright 2026 Collie Desktop contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Collie Desktop Design Invariants

This document defines the cross-platform design language, theming contract,
settings information architecture, responsive requirements, and verification
rules for Collie Desktop. Every UI addition or redesign must satisfy these
invariants.

For the full component-by-component audit of existing Collie UI surfaces, see
[docs/DESIGN-AUDIT.md](DESIGN-AUDIT.md).

---

## 1. One shared design language — mobile-phone viable everywhere

Collie Desktop is **not** a separate "desktop-only" design system. It shares one
coherent design language with `collieim-android` and must work cleanly on a
mobile phone display as well as desktop monitors.

- **Match mobile patterns first:** Reuse palette definitions, settings
  organization, visual pickers (such as inline palette swatch grids), contextual
  selection toolbars, and shared logic/data models wherever practical.
- **Responsive down to `360–420px` width:**
  - Never hardcode modal or container widths that overflow `360px` (for example,
    `AxoDialog.Content` `size="md"` must clamp via
    `min(400px, calc(100vw - 32px))` with `min-w-0`, not rigid `w-[400px]`).
  - Never hardcode toast `max-width: 500px–650px` or fixed 3-column media grids
    (`min-w-[360px]`) without responsive clamping.
  - Long unbroken strings (generated usernames, device IDs, URLs, room links)
    must wrap cleanly (`overflow-wrap: anywhere` / `break-all`) or truncate
    intentionally.
  - Multi-pane layouts (Settings sidebar + detail pane, Conversation list +
    timeline + Conversation Details panel) must collapse cleanly into
    single-pane drill-down navigation at narrow viewports instead of squeezing
    two columns or clipping off-screen.
- **Touch and keyboard parity:**
  - Never hide essential controls behind `:hover` only (always support
    `:focus-within` and visible touch affordances).
  - Keep primary interactive targets ≥40–44px on narrow/touch viewports with
    clear spacing between destructive and non-destructive actions.
  - Never nest interactive elements (`<button>` or `role="button"` inside
    another `role="button"`), and never strip `:focus-visible` outlines.

---

## 2. Settings organization, Collie Settings, and italicization

### 2.1 Top-level Settings ordering

Match `collieim-android` (`AppSettingsScreen.kt`) as closely as desktop
capabilities allow, keeping related sections grouped by dividers and removing
haphazard top-level clutter:

1. **Profile card**
2. **Account** (including Linked Devices where applicable)
3. **Appearance**
4. _— divider —_
5. **General** _(desktop-specific Signal preferences)_
6. **Notifications**
7. **Chats**
8. **Calls** _(desktop-specific Signal preferences)_
9. _— divider —_
10. **Privacy**
11. **Backups** _(with clear status/health indicator matching mobile)_
12. **Data Usage** _(Data and Storage)_
13. _— divider —_
14. **Collie** _(bold label, matching mobile’s dedicated Collie settings hub)_
15. **Help / Support** _(if shown)_
16. _— divider —_
17. **Internal** _(when enabled)_

Notes:

- **Do not place Starred Messages as a top-level Settings tab.** Starred
  messages belong in primary navigation / chat-list chrome (and per-chat access
  in Conversation Details / Conversation Header), not inside app preferences.
- **Do not pin Donate above General/Appearance/Chats.** Follow mobile’s Signal
  donation removal / placement policy rather than pushing it to the top of
  Settings.

### 2.2 Dedicated Collie Settings screen

Custom Collie settings belong inside the **Collie** settings section by default,
grouped into clear subsections matching `collieim-android`
(`CollieSettingsScreen.kt`):

- **Chats** — Message text filters, Web link preview images, and Collie chat
  behaviors.
- **Privacy** — Discard unknown first direct messages, Require approval for
  group invitations, Incoming call permissions (direct & group), Disable
  calling, Audio-only call PiP / background call navigation.
- **Hardening** — Database passphrase lock (with graceful platform support
  messaging rather than sitting disabled at the very top of Signal Privacy),
  Save debug logs to disk (local-only diagnostics).
- **Labs** _(when experimental features exist)_.

### 2.3 The Collie italicization rule

Whenever a Collie-added setting is displayed **outside** the Collie settings
screen (because it naturally belongs alongside an upstream Signal control—such
as Appearance palette/Pure Black/Message text size, Chats composer text
size/Smart Chat Tabs/Catch-all tab, Data Usage maximum message age,
Notifications reaction sound, or Conversation Details per-chat privacy, text
filters, incoming calls, and Group Hub):

- **Italicize its visible title** using a single shared helper component (e.g.,
  `CollieSettingTitle`, mirroring mobile’s `asCollieSettingTitle()`).
- **Keep descriptions, current values, subtitles, and section footnotes in
  normal (non-italic) style.**
- **Keep all controls inside the Collie Settings screen in normal style**
  (italicization distinguishes Collie additions injected into upstream Signal
  screens).

---

## 3. Complete theming, Pure Black, and automatic chat colors

### 3.1 Collie default brand palette (Redwood / Cream / Espresso)

Selecting the default `collie` appearance palette must render Collie’s actual
brand palette (from `collieim-android` `SignalTheme.kt`), **not** stock Signal
cool gray and ultramarine:

| Role                                | Light (`collie`)       | Dark (`collie`)          |
| ----------------------------------- | ---------------------- | ------------------------ |
| Primary background / canvas         | `#FFF8F0` (Warm Cream) | `#24130D` (Espresso)     |
| Surface container lowest            | `#FFFBF7`              | `#1D100B`                |
| Surface container low               | `#FFF4E5`              | `#2C1911`                |
| Surface container                   | `#FFF0DE`              | `#342017`                |
| Surface container high              | `#FCE9D0`              | `#3D241A`                |
| Surface container highest           | `#F8E2C0`              | `#48291C`                |
| Primary accent                      | `#96390C` (Redwood)    | `#F2982B` (Amber)        |
| Primary container                   | `#F2982B`              | `#6F270F` (Deep Redwood) |
| Secondary accent                    | `#2F4F3A` (Pine)       | `#B7C597` (Sage)         |
| Secondary container                 | `#B7C597`              | `#2F4F3A`                |
| Primary text (`onSurface`)          | `#24130D`              | `#FFF3DF`                |
| Secondary text (`onSurfaceVariant`) | `#5A4033`              | `#D8C3B2`                |
| Border / divider (`outlineVariant`) | `#B49D89`              | `#705849`                |
| Strong outline (`outline`)          | `#687E59`              | `#A9917F`                |

Named preset seeds from mobile (`tooling/user-theming/palettes.json`):

- **Blue (`blue_tonal_spot`):** `#3D6FD8` (`tonal_spot`)
- **Teal (`teal_vibrant`):** `#00897B` (`vibrant`)
- **Plum (`plum_expressive`):** `#B8860B` (`expressive`)
- **Slate (`slate_neutral`):** `#5B6B7A` (`neutral`)

**Custom** and **System** palettes must derive saturated, high-contrast tonal
surfaces and accents (matching Material tonal derivation—not muddy 6%
`color-mix` washes over flat gray).

### 3.2 Pure Black contract

Pure Black (`body.dark-theme.pure-black`) must be genuinely black **and**
visually structured:

- **True black base and primary chrome:** Primary canvas, chat list/timeline
  canvas, navigation sidebar/rail, conversation header, composer shell, settings
  canvas, and secondary windows (`passphrase_lock.html`, `DebugLogWindow`) must
  resolve to `#000000` (not `#191919`, `#121212`, or `$color-gray-95`/`90`).
- **Elevated cards and popovers stay distinguishable:** Cards, settings groups,
  dialogs, menus, and composer pills sit slightly elevated above `#000000`
  (tinted by the active palette or `#121212–#181818` surface step) with an
  explicit visible border (`1px solid` at ≥14–18% lightness or palette
  `outlineVariant`) because drop shadows are invisible on `#000000`.
- **Visible dividers between settings items:** Settings rows inside both
  `AxoList` cards and legacy `SettingsRow` lists must always have clear visual
  separation in Pure Black (hairline dividers + card outline contrast), never
  dissolving into an undifferentiated black wall.

### 3.3 Automatic and system chat colors

- Default outgoing chat bubble color must follow the active Collie brand /
  appearance palette (matching mobile’s Redwood default `#6F270F` for Collie
  default, and dynamically adapting for named/custom/system palettes), **not**
  hardcoded Signal ultramarine `#2267f5` / `#6448e5`.
- `--axo-color-surface-message-outgoing`, `--axo-color-surface-message-incoming`,
  and `--axo-color-brand-primary` must be mapped cleanly by appearance palettes.
- Automatic / System chat color must be available for **both** global default
  chat color and per-conversation overrides, falling back to the active
  appearance palette accent when the OS does not expose an accent color (common
  on Linux desktops).

### 3.4 No hardcoded legacy grays on themed surfaces

Do not use legacy SCSS `$color-gray-*` hex variables or inline raw hex colors on
surfaces that users see in Dark, Pure Black, or themed modes. Bind surfaces,
text, borders, badges, scrubbers, toasts, and pickers to semantic
`--axo-color-*` / `--appearance-*` CSS variables.

---

## 4. Information architecture and component rules

- **Audit placement before adding chrome:** Never stack permanent toolbars or
  expanded banners at the top of the chat list.
  - **Bulk selection** belongs behind a menu/context-menu entry that replaces
    the header with a contextual action bar only while selecting, with cleanly
    aligned `AxoCheckbox` controls in a fixed column.
  - **Group Hubs** must not permanently consume ~200px at the top of the chat
    list; use a compact entry point (navigation tab, header button/menu, or
    collapsible compact switcher) that opens a dedicated, scrollable screen or
    panel matching mobile.
- **Choose the right container (screen/panel vs. dialog):** Multi-step editors,
  searchable candidate lists, rule builders, and browsable collections (Group
  Hub editor, Starred Messages, Rule Builder) belong in full panels/sheets or
  properly constrained scrollable dialogs (`min-h-0 flex-1 overflow-y-auto` on
  list containers with sticky search/footer)—never jammed into `size="sm"`
  (`320px`) modals with broken scrolling.
- **Visual controls for visual choices:** Use an inline wrapping swatch grid
  (matching mobile’s `PalettePicker.kt`) for Appearance color palettes rather
  than a text-only dropdown + separate "Edit custom color" row.
- **Eliminate redundant controls:** Avoid duplicate navigation/minimize buttons
  (e.g., adjacent Back chevron and PiP button on the top-right of `CallScreen`,
  or duplicate "Open main chat" actions inside panels).
- **Axo primitives everywhere:** Never render raw HTML `<button>`, `<select>`,
  `<input type="checkbox|radio|date|number">`, or unstyled `<ul>/<li>` in app
  views. Always use Axo design system components (`AxoButton`, `AxoIconButton`,
  `AxoCheckbox`, `AxoSelect`, `AxoTextField`, `AxoPasswordField`, `AxoDialog`,
  `AxoList`, `AxoItem`, `AxoPanel`, `AxoScrollArea`).

---

## 5. Capturing UI screenshots for PRs

Every UI PR must include real screenshots captured from the running app in its
PR description.

### Recommended deterministic capture (mock-linked Electron)

`ts/test-mock/bootstrap.node.ts` exposes Playwright `Page` controls on the live
Electron window:

```ts
const window = await app.getWindow();
// Desktop capture
await window.setViewportSize({ width: 1200, height: 800 });
await bootstrap.screenshotWindow(window, 'feature-desktop-dark');

// Mobile-width capture
await window.setViewportSize({ width: 390, height: 844 });
await bootstrap.screenshotWindow(window, 'feature-mobile-pure-black');
```

Run focused suites headlessly on Linux via:

```sh
xvfb-run --auto-servernum pnpm run test-mock:focused \
  --suite ts/test-mock/<path-to-suite>.node.ts
```

For component-level visual verification, Axo Vitest Chromium tests (`pnpm run
test:axo`) can also capture rendered states alongside mock-linked app
screenshots.

### Checklist for UI PR descriptions

- [ ] Before and after screenshots attached/linked (for redesigns or fixes).
- [ ] Light, Dark, and Pure Black states verified where theming or surfaces
      changed.
- [ ] Narrow mobile viewport (`360–420px`, e.g., `390×844`) verified with zero
      horizontal overflow or clipped controls.
- [ ] Collie-added settings outside the Collie settings screen have italicized
      titles (and normal descriptions/values).
