---
name: EyeNova POS — Precision Optical Boutique
description: Daylight-calibrated retail POS and optical ERP interface with Obsidian Navy navigation chrome, crisp hairline tables, and Precision Cobalt primary actions.
colors:
  bg-canvas: "#f5f7fa"
  bg-surface: "#ffffff"
  bg-subtle: "#f8fafc"
  bg-muted: "#eef2f7"
  ink-primary: "#0b1220"
  ink-secondary: "#334155"
  ink-muted: "#475569"
  border-hairline: "#e2e8f0"
  border-strong: "#cbd5e1"
  rail-bg: "#0b1220"
  rail-header: "#070d19"
  rail-surface: "#131c2e"
  rail-border: "#1e293b"
  accent-primary: "#1d4ed8"
  accent-hover: "#1e40af"
  accent-soft: "#eff6ff"
  accent-border: "#bfdbfe"
  positive: "#059669"
  warning: "#d97706"
  critical: "#dc2626"
typography:
  headline:
    fontFamily: "Public Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Public Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.35
  body:
    fontFamily: "Public Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "0.6875rem"
    fontWeight: 600
    letterSpacing: "0.04em"
  numeric:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "0.875rem"
    fontWeight: 600
    fontFeature: "tnum"
rounded:
  md: "8px"
  lg: "10px"
  xl: "12px"
  2xl: "16px"
spacing:
  page: "20px"
  section: "16px"
  card: "14px"
  gutter: "12px"
components:
  button-primary:
    backgroundColor: "{colors.accent-primary}"
    textColor: "{colors.bg-surface}"
    rounded: "{rounded.lg}"
    padding: "10px 16px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
  button-secondary:
    backgroundColor: "{colors.bg-surface}"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.lg}"
    padding: "10px 14px"
  card:
    backgroundColor: "{colors.bg-surface}"
    rounded: "{rounded.xl}"
    padding: "14px"
---

# Design System: EyeNova POS — Precision Optical Boutique

## Overview

**Creative North Star: "Precision Optical Boutique"**

EyeNova POS pairs a bright clinical-retail daylight workspace (`#f5f7fa` canvas with pure `#ffffff` structured surfaces) with an Obsidian Navy command chrome (`#0b1220` sidebar rail, login veil, and customer-facing second display `#070d19`). Every price column, SKU, diopter power, QAR total, and batch expiration date renders in tabular monospace (`JetBrains Mono`) alongside crisp grotesk typography (`Public Sans`), giving front-counter opticians and back-office managers high scanability under bright boutique lighting and reliable touch ergonomics on iPad and desktop registers.

**Key Characteristics:**
- Daylight working canvas (`#f5f7fa`) paired with Obsidian Navy command rail (`#0b1220`) and crisp `1px` cool hairline borders (`#e2e8f0`).
- Restraint-first accent usage: Precision Cobalt (`#1d4ed8`) reserved strictly for primary interactive actions, active focus states, and optical prescription (RX) controls.
- Page-level natural vertical scrolling (`Shell` default `lockViewport = false`) for every ERP table and management directory, with fixed split-pane viewports (`lockViewport = true`) limited strictly to `/pos`, `/online-stock`, and `/customer-display`.

## Colors

### Primary
- **Precision Cobalt** (`#1d4ed8`, hover `#1e40af`, soft tint `#eff6ff`, soft border `#bfdbfe`): Primary checkout buttons, active filter pills, focus outlines, RX pills, and interactive hover highlights.
- **Obsidian Navy** (`#0b1220`, deep header `#070d19`, elevated surface `#131c2e`, hairline `#1e293b`): Left navigation command rail, primary active view tabs, Shift Close CTA, Login lock overlay, and dual-screen customer display.

### Semantic
- **Emerald** (`#059669`): Positive stock health, balanced reconciliation, profit metrics, cash drawer inflows, and confirmed settlements.
- **Amber** (`#d97706`): Low stock alerts, pending aggregator settlements (`Talabat`, `Snoonu`, `Rafeeq`), expiring batches, and Cash-on-Delivery workflow tags.
- **Crimson** (`#dc2626`): Out-of-stock states, expired lots, write-offs, COGS cost callouts, and destructive delete confirmations.

### Neutral
- **Daylight Canvas** (`#f5f7fa`): App workspace backdrop behind cards and data tables.
- **Clinical White** (`#ffffff`) & **Subtle Table Header** (`#f8fafc`): Card containers, modal sheets, and `DataTable` headers.
- **Ink Scale** (`#0b1220` primary, `#334155` / `#475569` secondary/muted) and **Cool Hairlines** (`#e2e8f0` default, `#cbd5e1` strong).

### Named Rules
**The Clear Surface Rule.** Interactive cards, KPIs, and table cells remain flat `#ffffff` with `1px` uniform `#e2e8f0` (or semantic 1px) borders — never warm beige `stone-*` tints, `teal-*` buttons, or multi-pixel accented top/left card stripes.

## Typography

**Body & UI Font:** `Public Sans` (`--font-sans`), system fallback stack.
**Numeric, Code & Label Font:** `JetBrains Mono` (`--font-mono`) with `font-variant-numeric: tabular-nums`.

- **Page Headlines** (`700`, `16px–20px`, tight tracking `-0.02em`): Top bar titles and `PageHeader` titles in `#0b1220`.
- **Table Headers & Technical Keys** (`JetBrains Mono`, `600`, `10px–11px`, uppercase, `tracking-wider`): Used strictly on column headers, SKU tags, RX powers (`-2.25`, `180°`), and QAR totals.
- **Touch Form Inputs** (`16px` on `< sm`, `12px–13px` on `sm+`): Prevents iOS Safari auto-zoom on iPad/phone registers while keeping desktop registers dense.

## Layout

- **Natural Page Scroll Model:** `Shell` renders a scrollable `<main className="overflow-y-auto overflow-x-hidden">` by default (`lockViewport = false`). All management and ERP routes (`/dashboard`, `/products`, `/batches`, `/cardex`, `/stock-count`, `/customers`, `/invoices`, `/online-orders`, `/purchases`, `/expenses`, `/treasury`, `/staff`, `/channels`, `/reports`, `/advisor`, `/settings`) use a single `<div className="p-3 sm:p-5 space-y-4 pb-10">` wrapper without trapping single tables in nested vertical scrollboxes.
- **Dedicated Split Workspaces (`lockViewport = true`):** Only `/pos` (catalog + sticky tender cart), `/online-stock` (product list + diopter grid), and `/customer-display` lock height to `h-dvh`.
- **Responsive Tables:** `DataTable` defaults to `scrollBody = false`, rendering horizontal `overflow-x-auto` tables on `md+` viewports and stacked touch cards on `< md` mobile screens.

## Elevation & Depth

Flat-by-default structural clarity. Depth is conveyed via `1px solid #e2e8f0` borders and tonal separation (`#f5f7fa` canvas -> `#ffffff` card -> `#f8fafc` table header -> `#eff6ff/65` row hover) with ultra-light resting shadow `0 1px 2px rgba(11, 18, 32, 0.03)`. Modals and drawers use `#0b1220` backdrops (`bg-[#0b1220]/55`–`/70` with subtle blur).

## Shapes

- **Cards, Drawers, KPIs & Filter Panels:** `12px` (`rounded-xl`) or `16px` (`rounded-2xl`) on outer dialogs.
- **Buttons, Inputs & Table Badges:** `8px` (`rounded-lg`) or `10px` (`rounded-[10px]`).
- **Minimum Touch Targets:** Primary interactive buttons, filters, and `TouchStepper` controls enforce `36px–44px` minimum height across tablet/phone break points.

## Components

### Navigation
- **Sidebar (`sidebar.tsx`):** Fixed Obsidian `#0b1220` rail (`224px` / collapse-able `68px`), `#070d19` header band, `#1d4ed8` active navigation pill, compact store switcher and active register status badge.
- **Topbar (`topbar.tsx`):** Sticky crisp `#ffffff` bar with `#e2e8f0` hairline bottom border, `Ctrl+K` command palette trigger, active shift status chip, and store lock shortcut.

### DataTable & Pagination (`data-table.tsx`, `pagination.tsx`)
- Header strip `#f8fafc` (`border-b border-[#e2e8f0]`), row dividers `slate-100`, row hover `#eff6ff/65`, and crisp pagination bar with tabular counts.

### Inputs & Select Controls (`searchable-select.tsx`, `.boutique-input`)
- Crisp `#ffffff` or `#f8fafc` background with `#e2e8f0` border; transitions on focus to `#1d4ed8` border with `3px` cobalt halo (`rgba(29, 78, 216, 0.15)`). Portal menus elevate above drawers (`z-[99999]`) and adapt into swipe-friendly bottom sheets below `640px`.

### KPI Cards (`kpi-card.tsx`)
- Uniform `1px` border (`#e2e8f0` default, or semantic `#bfdbfe` / emerald / amber / rose), subtle top-right icon badge (`rounded-md`), and `JetBrains Mono` `tabular-nums` metric value.

## Do's and Don'ts

### Do:
- **Do** use `p-3 sm:p-5 space-y-4 pb-10` on all single-table ERP pages so the outer `<Shell>` handles scrolling cleanly without nested vertical scrollbars.
- **Do** format every currency (`QAR`), diopter power (`-2.50`), CYL/Axis, invoice #, and quantity with `font-mono tabular-nums`.
- **Do** reserve Precision Cobalt (`#1d4ed8`) for primary actions, active filters, focus rings, and RX/optical indicators.

### Don't:
- **Don't** wrap `<DataTable>` inside `overflow-hidden` + `flex-1 min-h-0` page containers on single-table routes.
- **Don't** reintroduce warm gray (`stone-*` / `neutral-*`) or `teal-*` legacy palette classes into interactive UI components.
- **Don't** add partial multi-pixel accent stripes (`border-l-2`, `border-t-2`) onto rounded cards.
