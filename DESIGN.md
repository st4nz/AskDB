---
name: Text-to-SQL Agent — Executive Briefing Desk
description: Warm editorial data-briefing workspace for non-technical business and operations teams asking plain-English questions of Postgres.
colors:
  terracotta-coral: "#c84b31"
  terracotta-deep: "#b13d25"
  forest-pine: "#2b5b4e"
  ink-slate-rail: "#1b262c"
  ink-slate-hover: "#24333b"
  ink-slate-active: "#2b3c46"
  rail-border: "#2e404a"
  alabaster-paper: "#f7f4ee"
  briefing-white: "#ffffff"
  linen-elevated: "#f0ebe1"
  subtle-paper: "#faf8f4"
  hairline-rule: "#dfd8cc"
  rule-strong: "#c5bcad"
  ink-primary: "#162026"
  ink-secondary: "#46545d"
  ink-muted: "#5d6b74"
  rail-text: "#f7f4ee"
  rail-muted: "#a6b7c1"
  ok-pine: "#1f6f54"
  warn-amber: "#a35208"
  err-crimson: "#b42318"
typography:
  headline:
    fontFamily: "Source Sans 3, ui-sans-serif, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1.625rem"
    fontWeight: 700
    lineHeight: 1.24
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Source Sans 3, ui-sans-serif, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Source Sans 3, ui-sans-serif, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
  ui:
    fontFamily: "Source Sans 3, ui-sans-serif, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.4
  code:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Source Sans 3, ui-sans-serif, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    letterSpacing: "0.05em"
rounded:
  xs: "4px"
  sm: "6px"
  md: "7px"
  lg: "8px"
  sheet: "10px"
  pill: "999px"
spacing:
  xs: "6px"
  sm: "10px"
  md: "16px"
  lg: "20px"
  xl: "30px"
components:
  button-primary:
    backgroundColor: "{colors.terracotta-coral}"
    textColor: "{colors.briefing-white}"
    typography: "{typography.ui}"
    rounded: "{rounded.lg}"
    padding: "0 20px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.terracotta-deep}"
  button-outline:
    backgroundColor: "{colors.briefing-white}"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  chip:
    backgroundColor: "{colors.subtle-paper}"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.ui}"
    rounded: "{rounded.pill}"
    padding: "6px 12px"
  briefing-sheet:
    backgroundColor: "{colors.briefing-white}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.sheet}"
    padding: "28px 30px"
---

# Design System: Text-to-SQL Agent — Executive Briefing Desk

## Overview

**Creative North Star: "The Executive Briefing Desk"**

Text-to-SQL Agent reverses the conventional database IDE layout: non-technical business and operations users ask questions in plain English on a calm alabaster workspace and receive an executive briefing sheet first—headline takeaway, visual chart, and clean sortable table—while generated SQL remains tucked inside a collapsible `View SQL` drawer unless inspected. Power tools (Data Tables CRUD, SQL Studio, ER Diagram, CSV Import, Settings) anchor at the bottom of a dark ink-slate navigation rail rather than competing with the main analytical canvas.

The atmosphere favors editorial restraint over neon dark-mode chrome or dense toolbars. Generous breathing room, crisp hairline dividers, and tabular numerals make numbers immediately scannable without visual noise.

**Key Characteristics:**
- Warm alabaster daylight canvas anchored by a single dark ink-slate navigation rail
- Plain-English insight headline and side-by-side chart + table before any SQL code
- Single saturated Terracotta Coral action accent balanced against muted Forest Pine chart bars
- Subtle card elevation (`0 2px 10px`) reserved strictly for primary interactive sheets

## Colors

Warm paper neutrals and high-contrast ink carry 90%+ of every view so one coral action accent and one pine data accent hold immediate semantic clarity.

### Primary
- **Terracotta Coral** (`terracotta-coral`): Reserved strictly for primary user actions (`Ask`, active rail indicator strip, primary form submissions, focused field borders) and subtle selection tints.
- **Terracotta Deep** (`terracotta-deep`): Hover state for filled primary buttons to signal interactive depth cleanly.

### Secondary
- **Forest Pine** (`forest-pine`): Reserved exclusively for quantitative data visualizations (vertical/horizontal chart bars and comparative metrics) so data never competes visually with call-to-action buttons.

### Neutral
- **Alabaster Paper** (`alabaster-paper`): Application canvas behind every workspace view.
- **Briefing White** (`briefing-white`): Foreground paper surface for the hero Briefing sheet, Ask composer, tables, and secondary panels.
- **Linen Elevated** (`linen-elevated`): Recessed hover surfaces, skeleton loading fills, and secondary panel backgrounds.
- **Subtle Paper** (`subtle-paper`): Recessed input interiors, SQL drawer surfaces, and follow-up question chips.
- **Ink Slate Rail** (`ink-slate-rail`), **Rail Hover** (`ink-slate-hover`), **Rail Active** (`ink-slate-active`), and **Rail Border** (`rail-border`): Dark cool slate anchor exclusively for the 268px left navigation rail, paired with light **Rail Text** (`rail-text`) and muted **Rail Muted** (`rail-muted`).
- **Ink Primary** (`ink-primary`), **Ink Secondary** (`ink-secondary`), **Ink Muted** (`ink-muted`), **Hairline Rule** (`hairline-rule`), and **Rule Strong** (`rule-strong`): High-contrast typography hierarchy and crisp 1px borders.
- **Status Accents** (`ok-pine`, `warn-amber`, `err-crimson`): Used strictly for verified lineage badges, write-approval caution banners, and actionable error notices.

### Named Rules
**The One Action Accent Rule.** Never use Terracotta Coral for decorative borders or large background fills; reserve it strictly for primary actions, active focus indicators, and active navigation marks.
**The Calm Data Channel Rule.** Chart bars and quantitative encodings use Forest Pine so analytical visuals never fight Terracotta Coral primary buttons.

## Typography

**Display & Body Font:** `Source Sans 3` (bundled locally via `@fontsource/source-sans-3`, falling back to system sans-serif)
**Code Font:** `JetBrains Mono` (bundled locally via `@fontsource/jetbrains-mono`, falling back to system monospace)

**Character:** Clear editorial humanism from `Source Sans 3` keeps headlines authoritative and prose comfortable, while `JetBrains Mono` strictly delineates inspectable SQL statements, primary keys, and table column schemas.

### Hierarchy
- **Headline** (`700`, `1.625rem` / 26px, line-height `1.24`, tracking `-0.025em`): Leading plain-English finding on every briefing sheet, capped at `62ch` line measure.
- **Title** (`700`, `1.25rem` / 20px, line-height `1.3`, tracking `-0.02em`): Sub-view headings (`Data Tables`, `SQL Studio`, `ER Diagram`, `CSV Import`, `Settings`).
- **Body** (`400`, `1rem` / 16px, line-height `1.5`): Question inputs, explanatory prose, and assistant guidance.
- **UI** (`600`, `0.875rem` / 14px, line-height `1.4`): Button labels, rail items, and interactive chips.
- **Code** (`400`, `0.8125rem` / 13px, line-height `1.45`, monospace): Collapsible SQL inspector, schema tags, inline cell editing inputs, and ER column metadata.
- **Label** (`600`, `0.75rem` / 12px, uppercase where sectioned, tracking `0.05em`): Lineage metadata strips, rail section titles, and outline controls (`tabular-nums` on counts and timings).

### Named Rules
**The Monospace Boundary Rule.** Only SQL statements, schema identifiers, row IDs, and tabular cell editing use `JetBrains Mono`; natural-language headings, answers, and labels stay strictly in `Source Sans 3`.

## Layout

- **Two-column desktop frame:** Fixed `268px` left dark navigation rail paired with a fluid workspace (`1fr`) scrolling vertically inside the right pane (`height: 100vh`).
- **Focused content measure:** All primary and secondary views center inside a single `.desk-container` (`max-width: 1120px`, `padding: 26px 34px 48px`) so lines never span ultra-wide monitors.
- **Briefing anatomy:** Top Ask bar sits directly above the single hero Briefing sheet; inside the sheet, question echo -> headline takeaway -> verification lineage strip (`tabular-nums` row count, timing, model) -> optional `View SQL` drawer -> side-by-side chart and clean sortable table -> follow-up suggestion chips.
- **Mobile & tablet adaptation (`<= 960px`):** Collapses from two columns to a single stacked layout (`grid-template-columns: 1fr`), caps rail height at `240px`, tightens container padding to `18px 16px 32px`, and stacks split chart/table, tables explorer, and settings grids into single columns.

## Elevation & Depth

Surfaces rely primarily on warm tonal contrast (`#f7f4ee` alabaster canvas under `#ffffff` briefing sheets) plus crisp `1px solid` hairline borders (`#dfd8cc`). Only the primary interactive containers (`ask-composer` and `briefing-sheet`) carry a subtle ambient paper lift (`0 2px 10px rgba(27, 38, 44, 0.05)`).

### Named Rules
**The Whisper-Lift Rule.** Never apply heavy drop shadows, glassmorphism blur, or layered neon glows; depth is established with clean white sheets over warm alabaster and a single soft `10px` paper shadow.

## Shapes

Corners follow a restrained, functional ladder: `4px` on compact inline inputs and tags, `6px` on selectors and secondary rail items, `7px` on outline and rail buttons, `8px` on primary buttons and recessed drawers, `10px` on top-level briefing sheets and composers, and `999px` pill radii exclusively on status badges and follow-up question chips.

## Components

### Buttons
- **Primary (`btn-primary`):** Solid Terracotta Coral fill (`#c84b31`), crisp white label (`0.875rem`, `600` weight), `8px` radius, `44px` height, `0 20px` horizontal padding; darkens to `#b13d25` on hover and reduces opacity with `wait` cursor while disabled.
- **Outline (`btn-outline`):** White fill with `1px solid` hairline border (`#dfd8cc`), secondary ink text (`0.75rem`, `600` weight), `7px` radius, `6px 12px` padding; shifts background to `#f0ebe1` on hover.
- **Isolated Danger (`btn-danger-isolated`):** Separated by `16px` left margin inside write-approval flows, subtle border (`#dfd8cc`), crimson label (`#b42318`), shifting to soft crimson tint only on hover.

### Chips
- **Follow-up Prompt Chips:** Full pill radius (`999px`), subtle warm fill (`#faf8f4`), `1px solid` hairline border (`#dfd8cc`), `6px 12px` padding, `0.875rem` medium text; highlights with Terracotta Coral border and soft coral tint on hover.

### Cards / Briefing Sheet
- **Briefing Sheet (`briefing-sheet`):** White paper surface (`#ffffff`), `10px` radius, `1px solid #dfd8cc` border, `28px 30px` internal padding, subtle `0 2px 10px rgba(27, 38, 44, 0.05)` elevation, and internal `20px` vertical stack gap.

### Inputs & Composers
- **Ask Composer (`ask-composer`):** White outer frame (`10px` radius, `14px 16px` padding) containing a subtle `#faf8f4` textarea (`8px` radius, `10px 14px` padding, `1rem` body text); switches border to `#c84b31` and background to `#ffffff` on focus.
- **Focus Ring (`:focus-visible`):** High-visibility `2px solid #c84b31` outline with `2px` offset across keyboard-navigable controls.

### Navigation Rail
- **Dark Slate Rail (`nav-rail`):** `268px` dark `#1b262c` rail containing brand header + database connection badge (`#f7f4ee` text), primary `Ask & Briefings` button (`7px` radius, `3px` left Terracotta Coral active bar when selected), scrollable `RECENT BRIEFINGS` history list, and anchored `DATA TOOLS` footer (`Data Tables`, `SQL Studio`, `ER Diagram`, `Import CSV`, `Settings`).

## Do's and Don'ts

### Do:
- **Do** lead every analytical response screen with plain-English narrative, headline insight (`1.625rem` / `700`), and visual data before offering collapsible SQL details.
- **Do** keep navigation inside the `268px` `#1b262c` rail so the main workspace remains distraction-free.
- **Do** apply `font-variant-numeric: tabular-nums` to row counts, timings, and numerical columns.
- **Do** respect `@media (prefers-reduced-motion: reduce)` by disabling shimmer keyframes and transition timing when enabled.

### Don't:
- **Don't** put raw SQL code editors or dense database schema trees ahead of plain-English answers on the main briefing screen.
- **Don't** paint primary UI chrome or buttons with the `#2b5b4e` chart accent, or draw charts with `#c84b31` coral.
- **Don't** add multi-layer glassmorphic cards, drop-shadow walls, or unrequested dark-mode theme toggles over the warm alabaster desk.
