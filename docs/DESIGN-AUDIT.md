<!-- Copyright 2026 Collie Desktop contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Collie Desktop Comprehensive UI & Design Audit

- **Audit date:** 2026-12-08
- **Upstream Signal Desktop base compared:** `c1bd1e308` (`v8.40.0-alpha.1`)
- **Collie Desktop revision audited:** `6c5f0d684` (`origin/main`)
- **Mobile design reference:** `collieim-android` `origin/main` (`1abc6a6502`)
- **Methodology:** Complete `git diff c1bd1e308..HEAD` inventory of all 23 added
  UI files and ~70 modified UI/stylesheet files, evaluated against
  [docs/DESIGN-INVARIANTS.md](DESIGN-INVARIANTS.md) across visual design,
  information architecture (placement, screens vs. popups, redundant controls,
  list vs. grid), Pure Black & palette propagation, mobile-phone viewport
  usability (`360–420px`), accessibility, and `collieim-android` parity.
  _(Verification scope note: findings below are verified directly in source and
  CSS/DOM layout rules; live rendered before/after screenshots must be captured
  in each fix PR per `AGENTS.md`.)_

---

## PR History Check: Group Hub Design PRs

- **PR #98** (`https://github.com/0cwa/Collie-Desktop/pull/98`, merged as
  `1cb8c2335` — _"Give Desktop group hubs a dedicated room panel"_) **was
  merged.**
- **PR #99** (`https://github.com/0cwa/Collie-Desktop/pull/99`, merged as
  `d3caae180` — _"Let Desktop Group Hubs follow published directories"_) **was
  merged.**
- There is no unmerged Group Hub design PR. PR #98 moved room viewing into a
  dedicated panel and added collapse toggles, but left the expanded Group Hubs
  section occupying the top of the chat list and kept `GroupHubEditor` inside a
  cramped, unscrollable `size="sm"` modal with legacy `<Checkbox>` controls.

---

## Workstream 1 — Theming, Pure Black, Collie Brand Palette, Settings Dividers, Palette Picker & Automatic Chat Colors

### 1.1 Pure Black Incomplete Coverage & Missing Settings Dividers

- **Code locations:**
  - `ts/axo/_tailwind-theme/colors.css:467,533–536`
  - `ts/axo/_tailwind-theme/shadows.css:15`
  - `ts/axo/items/AxoList.dom.tsx:124`
  - `stylesheets/components/Preferences.scss:259,426`
  - `stylesheets/components/NavSidebar.scss:15`
  - `stylesheets/components/NavTabs.scss:29`
  - `stylesheets/components/ConversationDetails.scss`
  - Legacy `$color-gray-95`/`90`/`80`/`75` in `CompositionInput.scss:360`,
    `DebugLogWindow.scss:33`, `ReactionPickerPicker.scss`, `ContactModal.scss`,
    `AvatarEditor.scss`, `Toast.scss`, `_modules.scss:4854–4877`
- **Defects:**
  - `body.dark-theme.pure-black` overrides **only one variable**:
    `--axo-color-surface-primary: #000000`. Navigation rail, left sidebar,
    settings sidebar (`--axo-color-surface-secondary`), conversation header
    (`--axo-color-legacy-conversation-header-bg: #121212`), materials, and
    legacy SCSS surfaces all stay gray.
  - Settings dividers vanish in Pure Black: legacy `SettingsRow` uses
    `border-bottom: 1px solid var(--axo-color-border-primary)` (`rgba(255,255,255,6%)`
    → `#0f0f0f` on `#000000`), and `AxoList.Body` uses `bg-surface-card`
    (`rgba(150,150,150,8%)` → `#0c0c0c` on `#000000`) with drop shadows that
    are invisible on `#000000` and **zero dividers between sibling `AxoItem`
    rows**. Meanwhile named palettes jump `--axo-color-surface-card` abruptly to
    opaque `#33343a`/`#2a3735`.
- **Rethink / Redesign:**
  - Map Pure Black across all primary/base/chrome surfaces (`surface-primary`,
    `surface-secondary`, `legacy-conversation-header-bg`, sidebar, composer
    chrome, dialogs, secondary windows) while keeping elevated cards/menus
    distinct (`#101010–#161616` or palette-tinted elevated step) with crisp
    `1px` borders (`outlineVariant` / ≥16% contrast) and visible hairline row
    dividers between `AxoList` and `SettingsRow` items (matching mobile’s
    `ThemeOverlay.Collie.PureBlack`).

### 1.2 Default Collie Brand Palette & Washed-Out Custom/System Palettes

- **Code locations:**
  - `ts/windows/applyAppearancePalette.dom.ts:27–45`
  - `ts/axo/_tailwind-theme/appearance-palettes.css:1–212`
  - `ts/types/appearancePalette.std.ts`
  - `ts/windows/applyTheme.dom.ts`
- **Defects:**
  - Selecting default `'collie'` deletes `data-appearance-palette`, falling back
    to stock Signal cool gray (`#fafafa`/`#191919`) + Signal Ultramarine
    (`#3b45fd`/`#4655ff`) instead of Collie’s warm Redwood / Cream / Espresso /
    Pine brand palette from `collieim-android` (`SignalTheme.kt:106–249`).
  - Custom and System palettes mix 94% neutral gray with only 6%
    `--appearance-seed` and mix 74% `#282828` with 26% seed for
    `--appearance-accent-fill`, producing muddy gray tints instead of rich tonal
    palettes.
  - `appearance-palettes.css` only overrides ~18 `--axo-color-*` tokens,
    leaving `--axo-color-brand-primary`, `--axo-color-surface-message-outgoing`,
    `--axo-color-surface-message-incoming`, focus rings, badges, and legacy SCSS
    untouched.
- **Rethink / Redesign:**
  - Define explicit light/dark Collie default brand tokens matching mobile’s
    `SignalTheme.kt` (`#FFF8F0`/`#96390C`/`#2F4F3A` light;
    `#24130D`/`#F2982B`/`#6F270F`/`#FFF3DF` dark) and align named presets
    (`blue`, `teal`, `plum`, `slate`) with mobile `palettes.json`.
  - Compute Material-like tonal surface/container/accent/border tokens for
    Custom & System palettes in TypeScript (or OKLCH tonal formulas) instead of
    6% gray mixes, and propagate across all Axo brand/surface/bubble/border
    tokens.

### 1.3 Appearance Palette Picker UX & Custom Color Dialog

- **Code locations:**
  - `ts/components/Preferences.dom.tsx:1346–1386`
  - `ts/components/CustomAppearanceColorDialog.dom.tsx:1–125`
- **Defects:**
  - Hides color palettes in a text-only `<AxoSelectItem>` dropdown with zero
    visual color preview, plus a second separate settings row (`Edit custom
color`) that pops open a cramped `size="sm"` (`320px`) modal containing raw
    `<input type="color">` and `<input type="text">` inputs.
- **Rethink / Redesign:**
  - Replace the text dropdown and extra row with an **inline wrapping visual
    swatch grid** matching mobile’s `PalettePicker.kt` (multi-tone circular
    swatches with active ring + checkmark + palette name, System swatch, and a
    Custom swatch that opens an inline or clean Axo color picker with preset
    dots + hex input + live preview).

### 1.4 Automatic & System Chat Colors

- **Code locations:**
  - `ts/axo/_tailwind-theme/colors.css:193` (`--axo-color-surface-message-outgoing: #2267f5`)
  - `ts/types/ChatStyle.std.ts` (`DEFAULT_BUBBLE_COLOR`)
  - `ts/components/ChatColorPicker.dom.tsx:176`
  - `ts/util/systemChatColor.std.ts:47`
  - `ts/util/getCustomColorStyle.std.ts`
  - `ts/util/getChatBubbleColorData.std.ts`
- **Defects:**
  - Default outgoing bubble stays Signal ultramarine (`#2267f5`) instead of
    Collie Redwood (`#6F270F`) / active appearance palette accent.
  - `'system'` chat color is omitted when `conversationId == null` (blocking
    users from setting Automatic/System as the Global Default Chat Color!).
  - On Linux where Electron returns `""` for OS accent color,
    `getSystemChatAccent()` falls back to Signal `ULTRAMARINE` (`#6448e5`)
    instead of the active Collie appearance palette accent.
- **Rethink / Redesign:**
  - Wire automatic/default chat bubble colors directly to the active Collie
    palette (Redwood `#6F270F` for default Collie, tonal accent for named/custom/
    system palettes), expose Automatic/System in Global Default Chat Color, and
    fall back to the active appearance palette accent when the OS accent is
    absent.

### 1.5 Global Fixed-Width Axo Dialogs Overflowing 360px Viewports

- **Code locations:** `ts/axo/dialogs/AxoDialog.css:13–23`,
  `ts/axo/dialogs/_AxoBaseDialog.css:44–48`
- **Defects:** `.axo-dialog-content-md` hardcodes `w-[400px] min-w-[320px]`,
  overflowing 360px phones horizontally across multiple dialogs.
- **Rethink / Redesign:** Clamp dialog widths responsively
  (`w-[min(400px,calc(100vw-32px))] min-w-0` for `md`,
  `w-[min(320px,calc(100vw-32px))] min-w-0` for `sm`) and make dialog content
  layouts flex-column with `max-h-full` + `min-h-0` so scrollable bodies never
  clip.

---

## Workstream 2 — Settings IA, Mobile Ordering, Dedicated Collie Settings Screen, Italicization & Mobile-Width Split Pane

### 2.1 Top-Level Settings Navigation Ordering & Missing Collie Settings Hub

- **Code locations:**
  - `ts/components/Preferences.dom.tsx:2724,2822–2948`
  - `ts/state/smart/Preferences.preload.tsx`
  - `stylesheets/components/Preferences.scss`
- **Defects:**
  - Sidebar order diverges wildly from `collieim-android`
    (`AppSettingsScreen.kt`): **Donate** is pinned at the very top right under
    Account/Linked Devices, **Starred Messages** is shoehorned in as a top-level
    Settings page, General/Appearance/Chats/Calls/Notifications/Privacy/Data
    Usage/Backups are misordered, and there is **no dedicated Collie Settings
    screen at all**.
  - Custom Collie settings are scattered across General, Appearance, Chats,
    Calls, Notifications, Privacy, and Data Usage with **zero italicization**.
  - `Preferences.dom.tsx:2724` forces `NavSidebar` `requiresFullWidth` so
    Settings cannot collapse cleanly into single-pane drill-down on `360–420px`
    phones.
- **Rethink / Redesign:**
  - Reorder top-level Settings to match mobile (`docs/DESIGN-INVARIANTS.md`
    §2.1): Profile → Account, Appearance | divider | General, Notifications,
    Chats, Calls | divider | Privacy, Backups, Data Usage | divider | **Collie**
    (bold) | divider | Internal.
  - Remove Starred Messages from top-level Settings (relocated in Workstream 5)
    and align Donate with mobile’s policy (do not pin Donate at the top).
  - Build a dedicated **Collie** Settings screen mirroring
    `CollieSettingsScreen.kt` (Chats / Privacy / Hardening / Labs) and move
    Collie-owned settings there (`Save debug logs to disk`, `Database passphrase
lock`, `Disable calling`, `Allow incoming direct/group calls`, `Audio-only
call PiP`, `Discard unknown first direct messages`, `Require approval for
group invitations`, `Message text filters`, `Web link preview images`).
  - Implement a shared `CollieSettingTitle` component (italicizing visible
    setting titles only, keeping descriptions/values and Collie-page items
    normal) and apply it to every Collie setting that remains inside upstream
    Signal pages (Appearance: Color palette, Pure black, Message text size;
    Chats: Composer text size, Smart Chat Tabs, Catch-all tab; Notifications:
    Reaction notification sound; Data Usage: Maximum message age).
  - Make the Settings split pane responsive: side-by-side on wide screens,
    single-pane list → detail with Back button on narrow (`≤680px` / `360–420px`)
    viewports.

### 2.2 Collie Settings Sub-Components & Modals

- **Code locations:**
  - `ts/components/preferences/PassphraseLockSettings.dom.tsx:1–378`
  - `ts/components/PreferencesPhoneNumber.dom.tsx`
  - `ts/components/PreferencesLocalBackups.dom.tsx`
  - `ts/components/PreferencesBackups.dom.tsx`
  - `ts/services/backups/showLocalBackupAgeLimitDialog.dom.tsx:1–113`
  - `ts/state/smart/MessageAgeLimitSettings.preload.tsx`
- **Defects:**
  - `PassphraseLockSettings`: sits at the very top of Signal Privacy even when
    permanently unavailable on the platform; uses raw HTML `<input
type="checkbox">` (`lines 281–297`); lacks `<form>` wrapper so Enter does
    not submit (`lines 272–372`); lacks `autoFocus`; close `X` looks enabled
    while `pending`; enables submit before confirmation is typed; uses neutral
    button styling for Disable instead of destructive.
  - `showLocalBackupAgeLimitDialog.dom.tsx`: raw `<label>` spacing, no `<form>`
    Enter submit, no inline validation explanation when invalid.
  - `PreferencesPhoneNumber`, `PreferencesLocalBackups`, and
    `MessageAgeLimitSettings`: mix legacy `SettingsRow`/`SettingsControl` with
    Axo components (breaking Pure Black dividers and consistency) and lack
    Collie italicization where appropriate.
- **Rethink / Redesign:**
  - Move `PassphraseLockSettings` into **Collie → Hardening**, convert its raw
    checkbox to `AxoCheckbox.Root`, wrap modal in `<form>` with `autoFocus`,
    fix `pending` close button & confirmation gating, and style Disable as
    destructive.
  - Convert remaining Collie preference rows/dialogs to clean Axo primitives
    with `<form>` Enter submit and proper Pure Black contrast.

---

## Workstream 3 — Chat List Chrome: Group Hubs Rethink & Bulk Selection Redesign

### 3.1 Group Hubs Permanent Top-of-Chat-List Chrome

- **Code locations:**
  - `ts/state/smart/LeftPane.preload.tsx:175–182`
  - `ts/state/smart/GroupHubs.preload.tsx:110–214`
- **Defects:**
  - Mounted permanently inside `renderLeftPaneChatFolders` right above the chat
    list. Defaults to `isExpanded = true` with `max-h-36 overflow-y-auto`,
    eating ~200px of prime vertical chat-list real estate (and even with 0 hubs
    configured, still renders a permanent header row whenever the user has any
    group).
  - Un-italicized and visually inconsistent with `LeftPaneChatFolders` above it
    and the chat list below it.
- **Rethink / Redesign:**
  - **Remove the permanent Group Hubs box from the top of the chat list.**
  - Replace it with a clean, compact, zero-bloat entry point that works equally
    well on desktop and mobile phones: e.g., a dedicated compact **Group Hubs**
    button/icon in the chat-list header or primary navigation rail (or a clean
    toolbar entry matching mobile `MainActivity.kt` / `MainToolbar.kt`, plus
    quick-switching inside the dedicated Group Hubs panel/screen). Document the
    shared pattern so mobile and desktop converge cleanly.

### 3.2 Group Hub "Add Hub" / Editor Broken Scroll & Cramped Design

- **Code locations:**
  - `ts/components/GroupHubEditor.dom.tsx:23–212`
  - `ts/components/Checkbox.dom.tsx`
  - `ts/axo/AxoScrollArea.dom.tsx:208–238`
  - `ts/axo/dialogs/_AxoBaseDialog.css:44–48`
- **Defects:**
  - Uses `AxoDialog.Content size="sm"` (`320px` wide!) with an `AxoSelect`
    dropdown for General group and raw legacy `<Checkbox>` controls (no group
    avatars, cramped spacing, poor touch targets) dumped directly inside
    `AxoDialog.Body`.
  - **Broken scrolling:** `_AxoBaseDialog.css:46` constrains
    `.axo-dialog-content` without flex-column `min-h-0` propagation into
    `AxoScrollArea.Viewport`, and `GroupHubEditor` has **no bounded scrollable
    candidate list container** — so when a user has more than a handful of
    groups, the candidate list refuses to scroll / clips off the dialog!
  - Search input only appears when `candidates.length > 8` and scrolls away with
    the list instead of staying sticky.
- **Rethink / Redesign:**
  - Rethink Group Hub creation/editing as a proper full-height **panel/screen**
    (or responsive wide/full-height sheet on mobile with fixed header + sticky
    search + `flex-1 min-h-0 overflow-y-auto` scrollable list + sticky footer
    showing selected room count).
  - Show group avatars, member/subtitle cues, `AxoCheckbox` rows with ≥44px
    touch targets, and clear step hierarchy (1. Choose main General group → 2.
    Pick rooms to include). Fix the underlying `AxoDialog`/`AxoScrollArea`
    flex-scroll layout bug too so no other modal hits it.

### 3.3 Group Hub Room Panel & Published Directory

- **Code locations:**
  - `ts/state/smart/GroupHubs.preload.tsx:260–420`
  - `ts/components/GroupHubDirectory.dom.tsx:1–180`
  - `ts/state/smart/PublishedGroupHubPanel.preload.tsx:377–442`
- **Defects:**
  - `SmartGroupHubPanel` nests `overflow-y-auto` inside `ConversationPanel__body`
    (double scrollbars) and includes a redundant `"Open main chat"` button.
  - `PublishedGroupHubPanel` opens another cramped `size="sm"` modal with raw
    `<Checkbox isRadio>` items and unstyled `<p>` error text.
- **Rethink / Redesign:**
  - Flatten scroll ownership in `SmartGroupHubPanel` into one clean `AxoPanel`
    scroll container, remove redundant buttons, give rooms clear avatar/badge/
    unread visual hierarchy, and migrate `PublishedGroupHubPanel` +
    `GroupHubDirectory` to Axo radio/list/alert primitives with responsive width.

### 3.4 Permanent Bulk Select Bar & Staggered Unstyled Checkboxes

- **Code locations:**
  - `ts/components/LeftPane.dom.tsx:973–1014,1080–1134`
  - `ts/components/conversationList/BaseConversationListItem.dom.tsx:149–172`
  - `ts/components/conversationList/ConversationListItem.dom.tsx`
  - `ts/components/ConversationList.dom.tsx`
- **Defects:**
  - `LeftPane.dom.tsx:1080–1134` permanently mounts a row of **completely
    unstyled raw HTML `<button type="button">` elements** (`Select
conversations`, `Cancel`, `Archive`, `Mark unread`) right below Group Hubs!
  - `BaseConversationListItem.dom.tsx:150` renders a native `<input
type="checkbox">` inside
    `.module-conversation-list__item--contact-or-conversation__checkbox--container`,
    which has **zero CSS rules outside `StoriesSettingsModal.scss:17`** — causing
    checkboxes to float at haphazard, staggered horizontal positions on every
    row!
- **Rethink / Redesign:**
  - **Delete the permanent select bar completely.**
  - Enter selection mode from the chat-list header `...` menu and/or right-click
    context menu (`Select chats`) — matching mobile’s contextual action mode.
  - While selection mode is active, swap the chat-list header for a sleek Axo
    contextual action bar (Close `X` + `<N> selected` + `Archive` + `Mark
unread/read` icon/text actions).
  - Render aligned `AxoCheckbox.Root` controls in a fixed-width, vertically
    centered leading column with proper row tap-to-toggle behavior.

---

## Workstream 4 — Search Message Filters & Smart Chat Tabs / Criteria Rule Builder Redesign

### 4.1 Raw HTML Search Message Filters

- **Code locations:**
  - `ts/components/LeftPaneSearchInput.dom.tsx:231–297`
  - `stylesheets/components/LeftPaneSearchInput.scss:80–103`
  - `ts/components/leftPane/LeftPaneSearchHelper.dom.tsx`
  - `ts/components/leftPane/LeftPaneHelper.dom.tsx:51–58`
- **Defects:**
  - Renders raw native HTML `<input type="date">`, `<select>`, and unstyled
    `<button type="button">` ("Clear filters") squeezed at `max-width: 128px`
    under the search input. Ignores Axo tokens, Pure Black, and palettes, and
    breaks visually on 360px screens.
- **Rethink / Redesign:**
  - Replace raw HTML form elements with horizontal scrollable **Axo filter
    chips** (`From` author chip, `Date range` chip, `Unread` chip, `Clear` pill)
    opening clean Axo popovers/pickers (matching mobile Better Search), fully
    themed in Light / Dark / Pure Black and touch-friendly at 360px.

### 4.2 Smart Chat Tabs, Catch-All Tab & Criteria Rule Builder

- **Code locations:**
  - `ts/components/leftPane/LeftPaneChatFolders.dom.tsx`
  - `ts/state/smart/LeftPaneChatFolders.preload.tsx`
  - `ts/components/preferences/chatFolders/PreferencesChatFoldersPage.dom.tsx`
  - `ts/components/preferences/chatFolders/PreferencesEditChatFoldersPage.dom.tsx`
  - `ts/components/preferences/chatFolders/PreferencesCatchAllTabPage.dom.tsx:112`
  - `ts/components/preferences/chatFolders/ChatFolderRuleControls.dom.tsx:95,109,141`
  - `ts/components/criteria/RuleBuilder.dom.tsx:225–227,238,304,643,778,877,901,926`
  - `ts/state/smart/PreferencesChatFoldersPage.preload.tsx`
  - `ts/state/smart/PreferencesEditChatFolderPage.preload.tsx`
  - `ts/components/leftPane/LeftPaneConversationListItemContextMenu.dom.tsx`
- **Defects:**
  - Uses legacy `PreferencesContent`/`SettingsRow`/`SettingsControl` (losing
    dividers in Pure Black) and mixes raw HTML `<select>`, `<input
type="radio">`, `<input type="checkbox">`, and `<input type="number">`
    throughout `RuleBuilder`, `ChatFolderRuleControls`, and
    `PreferencesCatchAllTabPage`.
  - No Collie italicization on Collie-added Smart Tab / Rule / Catch-All
    headings inside Signal’s Chat Folders screens (unlike mobile’s
    `CollieFolderRulesSection.kt` & `CollieCatchAllTabEditorSheet.kt`).
  - Matched-chat preview uses a bizarre raw `<select>` dropdown instead of a
    visual matched-chats preview/inspector list (compare mobile’s
    `docs/evidence/criteria-rule-builder/` inspector).
  - Unaligned "Advanced rules" entry and dense nested rule rows overflow on
    narrow 360–420px panes.
- **Rethink / Redesign:**
  - Rebuild `ChatFolderRuleControls`, `PreferencesCatchAllTabPage`, and
    `RuleBuilder` with 100% Axo primitives (`AxoList`, `AxoItem`, `AxoSelect`,
    `AxoCheckbox`, `AxoSwitch`, `AxoTextField`, `AxoButton`, `AxoSegmentedControl`
    or pill toggles for `ALL`/`ANY`), structured card groups with crisp Pure
    Black borders, italicized Collie headings/titles via `CollieSettingTitle`,
    and a real collapsible/inline matched-chats preview list (with avatars &
    match count) replacing the raw `<select>` dropdown.

---

## Workstream 5 — Starred Messages Panel & Conversation Details / Per-Chat Collie Controls

### 5.1 Unstyled, Unscrollable Starred Messages Panel & Scattered Entry Points

- **Code locations:**
  - `ts/state/smart/StarredMessagesPanel.preload.tsx:26–161`
  - `ts/components/Preferences.dom.tsx:892–893,2854–2861`
  - `ts/components/conversation/MessageContextMenu.dom.tsx:188–202`
  - `ts/state/smart/ConversationPanel.preload.tsx`
- **Defects:**
  - **Completely unstyled raw HTML:** Renders bare `<section><h2><ul><li>` with
    browser default disc bullets, zero padding/theme tokens, raw buttons, and
    horizontal text overflow.
  - **Broken inside Settings:** Rendered without `AxoPanel.Root` /
    `AxoScrollArea`, cannot scroll, and overlaps the window titlebar.
  - Duplicate `<h2>` inside `ConversationPanel`.
  - `"View starred messages in this chat"` bloats **every message’s** context
    menu while being absent from `ConversationDetails` and `ConversationHeader`.
  - No star badge on starred messages in the timeline; items omit sender avatar,
    timestamp, attachment preview, and inline Unstar action.
- **Rethink / Redesign:**
  - Redesign `StarredMessagesPanel` as a proper `AxoPanel` + `AxoScrollArea`
    list of rich themed message cards (sender avatar/name, timestamp, text or
    attachment thumbnail preview, click-to-jump-to-message, inline Unstar icon
    button, clean empty state).
  - Relocate entry points: remove Starred Messages from top-level Settings and
    remove `"View starred messages in this chat"` from individual message
    context menus (keeping `Star` / `Unstar` on the message menu). Place global
    Starred Messages in primary chat-list navigation/menu, and per-chat Starred
    Messages in `ConversationDetails` + `ConversationHeader` `...` menu. Add a
    subtle star indicator on starred messages in the timeline.

### 5.2 Conversation Details Collie Controls, Per-Chat Privacy, Incoming Calls, Text Filters & Message Detail

- **Code locations:**
  - `ts/components/conversation/conversation-details/ConversationDetails.dom.tsx:496–508,596,669`
  - `ts/state/smart/ConversationDetails.preload.tsx`
  - `ts/state/smart/ChatPrivacySettings.preload.tsx:37–124`
  - `ts/state/smart/IncomingCallPermissionItem.dom.tsx:18–71`
  - `ts/components/conversation/AboutContactModal.dom.tsx:232`
  - `ts/state/smart/AboutContactModal.preload.tsx`
  - `ts/components/MessageTextFiltersRow.dom.tsx:11–90`
  - `ts/state/smart/MessageTextFiltersRow.dom.tsx`
  - `ts/components/conversation/ContactModal.dom.tsx`, `ContactModal.scss:99–115`
  - `ts/state/smart/ContactModal.preload.tsx`
  - `ts/components/conversation/MessageDetail.dom.tsx:295–300`
  - `ts/state/smart/MessageDetail.preload.tsx`
- **Defects:**
  - `ChatPrivacySettings` dumps 2–6 flat iconless rows directly into
    `ConversationDetails` with no section grouping/card boundary, repetitive
    descriptions, no Collie italicization, and renders even on official/blocked/
    terminated chats.
  - `ConversationDetails` overflows `360px` (`AxoContainer` `min-w-[320px]` +
    48px panel padding = `368px`).
  - **Asymmetrical Incoming Call Permission placement:** Hidden inside the
    read-only `AboutContactModal` (`320px` popup) for 1:1 DMs, yet placed in
    `ConversationDetails` for groups; silently disabled with no explanation when
    device calling is turned off; call buttons in `ConversationHeader` /
    `ContactModal` still appear visually enabled when calling is disabled; no
    Collie italicization.
  - `MessageTextFiltersRow`: missing leading icon, chevron, active rule count
    badge, and Collie italicization; raw `<label>` inside modal.
  - `Group Hub` card sits overly prominently as the first card on every GV2
    group even when no hub is configured, un-italicized.
  - `MessageDetail` Source Device ID shows a bare integer (`1`, `2`) with no
    explanation ("Primary device" vs. "Linked device #2") or copy affordance.
  - `ContactModal.scss` uses hardcoded legacy colors ignoring Pure Black &
    palettes, ignores `deviceCallingDisabled`, and misaligns moderation icons.
- **Rethink / Redesign:**
  - Group per-chat Collie overrides (Privacy overrides, Incoming calls, Text
    filters, Group Hub when applicable) into a clean, clearly structured
    **Collie** card or drill-down section inside `ConversationDetails` (hidden
    for official/blocked/terminated chats), with every Collie title italicized
    via `CollieSettingTitle`, icons, active-value summaries, and responsive
    padding fitting `360px`.
  - Unify DM and Group Incoming Call Permission inside `ConversationDetails`
    (instead of burying DMs inside `AboutContactModal`), show a clear inline
    note/link when global calling is disabled, and visually disable/annotate
    call buttons across `ConversationHeader` and `ContactModal`.
  - Upgrade `MessageTextFiltersRow` with icon + active filter count + chevron +
    Axo modal controls, modernize `ContactModal.scss` to Axo tokens, and enrich
    `MessageDetail` Source Device ID with human-readable label + copy button.

---

## Workstream 6 — Timeline Navigation, Message Surfaces & Group Admission Actions

### 6.1 Conversation History Scrubber

- **Code locations:**
  - `ts/components/conversation/ConversationHistoryScrubber.dom.tsx:35–313`
  - `ts/state/smart/Timeline.preload.tsx:243–310`
  - `ts/components/conversation/Timeline.dom.tsx`
  - `stylesheets/_modules.scss:4832–4878`
- **Defects:**
  - Thumb clipping math bug at 0% and 100%; dead `--scrubber-fraction` CSS var.
  - Hardcoded legacy `$color-gray-*` colors ignore Pure Black & appearance
    palettes.
  - Overlaps native scrollbar and `.module-timeline__scrolldown-buttons`.
  - `pointerEvents: 'none'` prevents hover reveal; unmounts on every `items`
    change (dropping active drag/keyboard focus); uses browser default locale
    instead of app locale; narrow `36px` touch hit area.
- **Rethink / Redesign:**
  - Fix clamping math, keep scrubber mounted stably across item updates, bind
    track/thumb/pill to `--axo-color-*` / `--appearance-*` tokens with crisp
    Pure Black border, offset cleanly from scrollbar and scroll-down FAB, format
    dates using app locale, and provide ≥44px touch drag hit area.

### 6.2 Jump to Date & DatePicker (+ Header Menu Bug)

- **Code locations:**
  - `ts/components/conversation/JumpToDateDialog.dom.tsx:29–162`
  - `ts/components/DatePicker.dom.tsx:27–207`
  - `ts/components/conversation/ConversationHeader.dom.tsx:424`
- **Defects:**
  - Awkward two-layer modal → nested popover UX; borderless popover blends into
    Pure Black; tiny 18–22px month navigation buttons and 32×36px day cells; no
    `<form>` Enter submit; validation errors lack `role="alert"` and
    `text-destructive`; no `minValue` or date-activity cues.
  - Stray `onClick={onSearchInConversation}` attached to the header `more`
    button (`ConversationHeader.dom.tsx:424`).
- **Rethink / Redesign:**
  - Collapse Jump to Date into a single-step inline calendar dialog/sheet (no
    nested popover inside a modal), add crisp Pure Black borders, ≥36–40px tap
    cells, `<form>` Enter submit, accessible `role="alert"` destructive errors,
    and remove the stray `onSearchInConversation` handler on `more`.

### 6.3 Local Translation UI

- **Code locations:**
  - `ts/components/conversation/ConversationHeader.dom.tsx:869–876`
  - `ts/components/conversation/MessageContextMenu.dom.tsx:173–177`
  - `ts/components/conversation/Message.dom.tsx:2484–2503`
  - `ts/components/conversation/TimelineMessage.dom.tsx`
  - `stylesheets/_modules.scss:1053–1069`
- **Defects:**
  - Stuffed as the first item of the header `...` menu with no icon, separator,
    or Collie italicization and a verbose 44-character label; invisible state
    when off.
  - Translated message lacks a `"Hide translation"` action and Retry/Dismiss
    controls on error; hardcodes `lang="en"`; persistent `role="status"` spams
    screen readers; caption blends into message body.
- **Rethink / Redesign:**
  - Give translation a clean, concise italicized menu entry with icon/divider
    (and an unobtrusive top banner/chip when auto-translate is active in a chat),
    style the inline translated block cleanly with a distinct secondary caption,
    proper dynamic `lang`, inline Hide / Retry / Dismiss controls, and live
    announcements only on state transitions.

### 6.4 Filtered Timeline Messages, Locally Removed Attachments, Media Gallery & Incoming Image Previews

- **Code locations:**
  - `ts/components/conversation/FilteredTimelineMessage.dom.tsx:10–51`
  - `ts/components/conversation/TimelineItem.dom.tsx`, `TimelineItem.preload.tsx`
  - `ts/components/conversation/Message.dom.tsx:2427,3079–3090`
  - `ts/components/conversation/media-gallery/MediaContextMenu.dom.tsx:90–111`
  - `ts/state/smart/MediaContextMenu.preload.tsx`
  - `ts/components/DeleteAttachmentConfirmationDialog.dom.tsx`
  - `ts/components/conversation/media-gallery/AttachmentSection.dom.tsx:28–37,93–107`
  - `ts/components/conversation/media-gallery/MediaGallery.dom.tsx:171,225`
  - `ts/components/conversation/media-gallery/LinkPreviewItem.dom.tsx:105`
  - `ts/components/conversation/ImageGrid.dom.tsx:137–143`
- **Defects:**
  - `FilteredTimelineMessage`: flush-left unpadded button overlaps select-mode
    checkboxes and wraps a `<button>` inside a `tabIndex={0}` container.
  - `MediaContextMenu`: adjacent `"Remove from this device"` and `"Delete"`
    share the identical `trash` icon with no destructive distinction.
  - `Message.dom.tsx`: `hasLocallyRemovedAttachment` renders unstyled plain
    inline text that looks like a sent message, mismatches `--message-text-size`,
    and disrupts bubble metadata layout.
  - `MediaGallery` & `LinkPreviewItem`: fixed `min-w-[360px]` and
    `repeat(3,minmax(100px,120px))` overflow 360px phones; duplicate React keys
    for repeated URLs; empty `<h3>` and nested `<a>` inside `LinkPreviewItem`.
  - `ImageGrid`: downloaded incoming JPEG/PNG lacking a thumbnail silently
    traps the user on a permanent blurhash/blank placeholder with no tap-to-view
    cue.
- **Rethink / Redesign:**
  - Render `FilteredTimelineMessage` as a padded, select-safe Axo pill/card
    without nested focusables; differentiate `"Remove from this device"` (e.g.,
    device/storage icon) from destructive `"Delete"`; render locally removed
    attachments as a subtle muted status chip with icon; make MediaGallery grids
    fluid (`repeat(auto-fill, minmax(96px, 1fr))`, `min-w-0`) and fix
    `LinkPreviewItem` semantics/keys; show a clear tap-to-view overlay/fallback
    on `ImageGrid` when a downloaded image lacks a thumbnail.

### 6.5 Group Admission Review (`MessageRequestActions`) & Reaction Picker

- **Code locations:**
  - `ts/components/conversation/MessageRequestActions.dom.tsx:140–257`
  - `ts/components/conversation/MessageRequestActionsConfirmation.dom.tsx`
  - `ts/state/smart/ConversationHeader.preload.tsx:198–200`
  - `ts/components/conversation/ReactionPicker.dom.tsx:94`
  - `ts/components/ReactionPickerPicker.dom.tsx:38–51`
  - `stylesheets/components/ReactionPickerPicker.scss`
- **Defects:**
  - `ConversationHeader.preload.tsx:198–200` drops the `'unblock'` intent and
    hides Accept inconsistently vs. the inline bar.
  - Up to 4 action buttons (3 adjacent destructive) crowd 360–420px viewports;
    generic copy appears when `groupAdmissionReviewId === false`.
  - `ReactionPickerPicker`: `typeof selected === 'number'` bug makes
    `isSomethingSelected` always `false`; missing `aria-pressed`; hardcoded
    `$color-gray-*` ignores Pure Black & appearance palettes.
- **Rethink / Redesign:**
  - Fix the dropped `'unblock'` intent and Accept consistency, clarify
    admission-review copy, arrange 4 buttons in a clean 2×2 or stacked
    primary/destructive layout on narrow viewports so Accept is separated from
    destructive actions, fix `ReactionPickerPicker` selection detection +
    `aria-pressed`, and theme it with Axo/palette tokens.

---

## Workstream 7 — App Shell, Composer, Voice Recording, Calling Controls, Profile Editors & Secondary/Error Windows

### 7.1 `CallingBackgroundBar` & `CallingHeader` (and `CallControls` Narrow Overflow)

- **Code locations:**
  - `ts/components/CallingBackgroundBar.dom.tsx:1–88`
  - `ts/components/App.dom.tsx:11,116–119`, `stylesheets/components/App.scss:14–20`
  - `ts/components/CallManager.dom.tsx:108,296–302,394–404,498–500`
  - `ts/state/smart/CallManager.preload.tsx:422–432,484–485`
  - `ts/components/CallScreen.dom.tsx:159–161,1081–1086,1127–1131`
  - `ts/components/CallingHeader.dom.tsx:19,32,48,103–120`
  - `stylesheets/components/CallControls.scss:13,16,117–119`
- **Defects:**
  - `CallingBackgroundBar` mounts at the **bottom** of `.App`, competing with
    the composer, mobile virtual keyboards, and `ToastManager` (which overlaps
    it!); uses flat `bg-surface-primary` (invisible in Pure Black); wraps into
    two tall rows at 360px; shows no live call timer or tap-to-return on the
    banner; uses static `"Mute"` label even when muted; icon buttons are `32px`.
  - `CallScreen.dom.tsx:1084` reuses `CallingPip__RegionLabel` as the ARIA label
    for the full call screen.
  - `CallingHeader.dom.tsx:103–120` puts a left-pointing Back-to-App chevron
    right next to `pip` on the **top-right** corner — backwards directional
    model + two adjacent unlabeled minimize buttons + collision on 360px screens.
  - `CallControls.scss` sets `flex-basis: 480px; flex-shrink: 0`, overflowing
    360–420px screens.
- **Rethink / Redesign:**
  - Move `#calling-background-bar-outlet` to the **top** of `.App` (below
    TitleBar / above `.Inbox`) with a distinct active-call banner surface,
    `tabular-nums` live timer, click-anywhere-on-banner to return, single-row
    `flex-nowrap` layout at 360px, dynamic Mute/Unmute label, and ≥40–44px
    targets.
  - Move Back-to-App to the **top-start** corner of `CallingHeader`, remove the
    redundant `pip` button when Background mode handles audio-only minimization,
    fix the full-screen call ARIA label, and make `CallControls` responsive down
    to `360px`.

### 7.2 Composer Text Size, Touch Actions & Voice Note Pause/Resume

- **Code locations:**
  - `ts/state/smart/CompositionArea.preload.tsx:45,109,314`
  - `ts/components/CompositionArea.dom.tsx:926–993,1417–1493`
  - `ts/components/CompositionInput.dom.tsx:1055–1059`
  - `stylesheets/components/CompositionInput.scss:30–41,65–95,276–283,346–361,427–431`
  - `stylesheets/components/CompositionArea.scss:18–174,188–222`
  - `ts/components/CompositionRecording.dom.tsx:24–26,66–92,126–162`
  - `ts/state/smart/CompositionRecording.preload.tsx`
  - `ts/components/RecordingComposer.dom.tsx:13–47`
  - `stylesheets/components/CompositionRecording.scss:7–43`
  - `stylesheets/components/RecordingComposer.scss:7–24`
- **Defects:**
  - At 22px and 28px composer text size, `.module-composition-input__input__scroller`
    hardcoded `max-height: 70px` clips messages by line 2, and
    `.module-composition-input__at-mention` hardcodes `height: 22px` and legacy
    `$color-gray-*`.
  - `.CompositionArea__toggle-large` is `:hover`-only (unreachable on touch or
    keyboard), compact mode shows no Send button when `dirty` on touchscreens,
    and icon slots are `28–32px`.
  - `CompositionRecording`: keeps pulsing the bright red mic even while
    `isPaused === true` (and ignores `prefers-reduced-motion`); timer lacks
    `tabular-nums`; no `aria-live` announcement on pause/resume.
  - `RecordingComposer`: 3 full text buttons (`Cancel`, `Pause`/`Resume`,
    `Send`) in one non-wrapping row crush the waveform to `0px` and overflow
    360–420px screens, with `Cancel` and `Pause` identically styled right next
    to each other.
- **Rethink / Redesign:**
  - Scale composer scroller `max-height` and mention pill sizing proportionally
    with `--composition-input-font-size`, migrate composer SCSS grays to Axo
    tokens, expose `:focus-within` / visible Send on dirty/touch, stop mic
    pulsing and display clear Paused state when paused, add `tabular-nums` +
    `aria-live`, and convert recording controls to clean, touch-sized icon
    buttons (destructive `trash` separated on start, `pause`/`mic` toggle,
    primary `send-fill` on end) so the waveform breathes cleanly at 360px.

### 7.3 Startup Passphrase Unlock Window (`passphrase_lock.html`)

- **Code locations:**
  - `passphrase_lock.html:1–98`
  - `ts/passphraseLock/window/start.dom.ts:1–82`
  - `ts/passphraseLock/controller.main.ts:396–415`
- **Defects:**
  - **Permanent UI lockout bug:** on `result.status === 'database-error'`,
    `start.dom.ts:63–67` returns early without calling `setBusy(false)`, leaving
    inputs permanently disabled with a wait cursor and no Quit/Retry button.
  - Ignores Pure Black, appearance palettes, `lang`, and `dir`; dark-mode error
    text `#c33` on `#191919` fails WCAG AA (`3.18:1`); no visible `<label>` or
    passphrase show/hide toggle; fixed unresizable `420×360` window overflows
    360px screens; zero Collie branding.
- **Rethink / Redesign:**
  - Pass theme/Pure Black/palette/locale/`dir` into the unlock window, style
    with Axo/Collie palette tokens (≥4.5:1 error contrast), fix the
    `database-error` lockout with explicit Quit/Retry recovery, add visible
    `<label>`, show/hide reveal toggle (`≥44px`), Collie emblem, and resizable
    minimum dimensions (`minWidth: 340, minHeight: 320`).

### 7.4 Local Debug Log Window, Support/Error Dialogs, Error Boundaries & Toasts

- **Code locations:**
  - `ts/components/DebugLogWindow.dom.tsx:1–141`, `stylesheets/components/DebugLogWindow.scss:1–67`,
    `ts/windows/debuglog/app.dom.tsx`, `app/main.main.ts:1572–1575`
  - `ts/components/DebugLogErrorModal.dom.tsx:1–35`
  - `ts/components/CallQualitySurveyDialog.dom.tsx:295–315`
  - `ts/components/KeyTransparencyErrorDialog.dom.tsx:1–62`
  - `ts/components/preferences/linkedDevices/PreferencesLinkedDevicesPage.dom.tsx:935–995`
  - `ts/components/CrashReportDialog.dom.tsx:1–47`
  - `ts/components/DialogRelink.dom.tsx:20–48`, `ts/components/LeftPaneDialog.dom.tsx:100–182`,
    `stylesheets/components/LeftPaneDialog.scss:21–22,215,236`
  - `ts/components/DonationsErrorBoundary.dom.tsx:48–66`
  - `ts/components/conversation/ErrorBoundary.dom.tsx:44–59`, `stylesheets/_modules.scss:1734–1786`
  - `ts/components/ToastManager.dom.tsx:687,838,853,934`, `ts/components/Toast.dom.tsx:55–98`,
    `stylesheets/components/Toast.scss:21–24`, `stylesheets/components/ToastManager.scss:10,53`
- **Defects:**
  - `DebugLogWindow`: fixed unresizable `700×500` window; legacy `<Button>`
    (broken disabled contrast in light mode) and `$color-gray-*` (ignores Pure
    Black & palettes); `white-space: pre-line` collapses stack-trace indentation
    and `overflow-x: hidden` clips lines; unstyled `role="alert"` errors; no
    save spinner (`pending`) or saved-file confirmation banner; mixes external
    `Collie Support` with local actions.
  - `KeyTransparencyErrorDialog`: replaces Key Transparency failure explanation
    with generic `debugLogLocalExplanation`, lacks `AxoDialog.Header`, uses tiny
    `size="sm"` body button, overflows 360px.
  - `CallQualitySurveyDialog`: mixes inline link and tiny `size="sm"` debug log
    button; overflows 360px.
  - `CrashReportDialog`: no `pending` spinner while processing crash dumps.
  - `DialogRelink` / `LeftPaneDialog`: triggers primary-device `reregister()`
    with no confirmation and wrong `relink` icon; nests `<button>` inside
    `role="button"`; hardcoded `#ffd624` warning colors; contradictory tooltip
    `min-width: 280px` / `max-width: 250px`.
  - `DonationsErrorBoundary`: returns `null` fallback (blank dead pane after
    dismissing modal).
  - `conversation/ErrorBoundary`: strips `:focus-visible` outline (`outline:
none`), uses `<div role="button">` with hardcoded `$color-gray-*`.
  - `ToastManager` / `Toast`: hardcoded `500–650px` widths overflow 360px;
    legacy `$color-gray-75` blends into Pure Black; invalid nested `role="button"`
    breaks keyboard focus on Undo / Open debug log.
- **Rethink / Redesign:**
  - Make `DebugLogWindow` resizable (`minWidth: 340`), Axo-styled, `pre-wrap` +
    `overflow-wrap: anywhere`, styled destructive errors, `pending` Save CTA,
    and saved-file status banner with path + Reveal + Copy.
  - Restore real Key Transparency failure copy and clean footer/inline actions
    across `KeyTransparencyErrorDialog`, `CallQualitySurveyDialog`,
    `ContactSupportDialog`, and `CrashReportDialog`.
  - Fix `ToastManager` width clamping (`min(..., calc(100vw - 32px))`), Axo
    surface/border tokens, and non-nested native action `<button>`.
  - Give `DonationsErrorBoundary` and `conversation/ErrorBoundary` accessible
    Axo inline fallback cards with `axo-focus-ring` and Retry + Open debug log
    buttons; fix `DialogRelink` confirmation/icon and `LeftPaneDialog` nested
    button + tooltip widths.

### 7.5 Avatar Photo Error & Username Random Nickname Generator

- **Code locations:**
  - `ts/components/AvatarEditor.dom.tsx:83,214–285`,
    `stylesheets/components/AvatarEditor.scss:25–44,81–94`
  - `ts/components/AvatarUploadButton.dom.tsx:17–63`
  - `ts/components/UsernameEditor.dom.tsx:350–352,424–459`
- **Defects:**
  - `AvatarEditor`: stale `hasPhotoError` persists when switching to Text mode,
    picking a preset, or clearing; surrounding `AvatarEditor.scss` uses `9px`
    text and hardcoded `$color-gray-*`.
  - `UsernameEditor`: 32-char generated nickname + discriminator overflows 360px
    horizontally (missing `break-all`); `Generate` button uses identical
    `strong-secondary size="lg"` styling as `Cancel` and floats awkwardly
    between helper text and the modal footer; overwrites typed input silently
    with no `aria-live` announcement.
- **Rethink / Redesign:**
  - Clear `hasPhotoError` on any mode/preset/clear change and modernize
    `AvatarEditor.scss` to Axo tokens and readable ≥12px labels.
  - Attach Generate inline with the nickname field (`subtle-secondary` /
    compact icon+label action), add `max-w-full break-all` to the username
    preview header, and announce generated handles via `aria-live="polite"`.
