# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Front-counter optical consultants, cashiers, optometrists, and store administrators/owners operating EyeNova Optical Trading in Qatar (primarily 02 Mall, Al Kheesa, Doha, and multi-branch/enterprise views). Operators use the system on desktop monitors, counter POS screens, and iPad touch displays under bright retail boutique lighting, alongside mobile/tablet devices for floor fulfillment.

## Product Purpose

EyeNova POS & Optical ERP unifies high-speed counter billing (ready-made contact lenses, toric/prescription lenses, frames, sunglasses, solutions, optical Rx records, and customer credit) with real-time batch/FEFO inventory control, procurement/RTV, multi-channel reconciliation (Shopify, Talabat, Snoonu, Rafeeq, WhatsApp), Qatar WPS staff payroll, treasury ledger accounting, and AI commercial intelligence.

## Positioning

Unlike generic retail SaaS dashboards or disjointed POS add-ons, EyeNova runs an optical-grade clinical & financial single-source-of-truth where every sale, refund, exchange, stock audit, purchase receipt, payroll disbursement, and Shopify variant check reconciles atomically against Company Treasury and batch cost layers in QAR (Asia/Qatar UTC+3).

## Operating Context

- Bright optical boutique and dispensary lighting requiring crisp daylight contrast and zero low-contrast glare.
- Mixed mouse/keyboard shortcuts (`F1–F12`, `Ctrl+1..0`, `Ctrl+K`) and iPad/touch ergonomics (40–44px minimum touch targets where needed without bloating dense tables).
- Multi-currency procurement (`QAR`, `USD`, `AED`, `SAR`, `EUR`) and bilingual receipt/Rx output (English + Arabic).
- Single-table management views (Invoices, Customers, Catalog, Batches, Expenses, Treasury, Audit, Staff) must scroll seamlessly at the page level rather than trapping rows inside tiny inner scrollable containers, while keeping horizontal table overflow accessible on narrower screens.

## Capabilities and Constraints

- Stack: Next.js 16 App Router, React 19, TypeScript, Tailwind CSS v4, Zustand, Prisma + PostgreSQL (Supabase), jsPDF, Lucide React.
- All business logic, API endpoints, RBAC (`STAFF`, `OPTOMETRIST`, `STORE_ADMIN`, `SUPER_ADMIN`), atomic transactions, and PDF/WhatsApp/AI integrations must remain 100% functional without regression.
- Terminal `/pos` checkout operates as a split-pane fixed register viewport; all other management & analytical views should flow naturally within a unified scrollable workspace pane.

## Brand Commitments

- Brand: EyeNova Optical Trading (eyeNova.com.qa) — existing `/logo.png` asset must be preserved cleanly.
- Visual Direction Confirmed: **Precision Optical Boutique** — crisp alabaster/ice-white daylight ground (`#F6F8FB` / `#FFFFFF`), deep obsidian-navy primary chrome (`#0B1220` / `#0F172A`), sharp sapphire (`#1D4ED8` / `#2563EB`) and emerald (`#059669`) optical/financial signals, streamlined operational density, whole-page scrolling on single-table pages.
