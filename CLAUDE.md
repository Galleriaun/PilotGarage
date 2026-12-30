# CLAUDE.md

Guidance for Claude Code in this repo. **Kept short on purpose** (it is read on every message). The full per-feature history — every migration, decision and lesson — lives in [`docs/CHANGELOG.md`](docs/CHANGELOG.md): `grep` it by migration number (`057`), feature or function name before touching an area. Append new history there, not here; only add a line here when it is a rule that applies everywhere.

## Working rule

**Tests first, then implementation** (owner rule, 2026-10-01).

- **Database changes:** add the new `PASS N` block to `supabase/tests/rls_smoke_test.sql` **before** the migration, then write the migration to make it pass. Last used: **PASS 55**.
- **Client logic** (money math, selectors, filters, parsers): a Node fixture in `scripts/test-*.mts` that imports the real module (`node --experimental-strip-types scripts/test-x.mts`); watch it fail for the expected reason, then implement. No unit-test runner; CI runs typecheck + build only.
- **Bug fixes:** first a test that reproduces the bug.
- **Not testable up front** (pure layout): say so, verify in the browser afterwards (giriş gerektiren ekranlar için scratchpad harness + `dist/assets/*.css`).

## PilotGarage

One mobile-first PWA for two businesses: **PilotGarage** (`SERVIS`, oto ekspertiz/servis) and **Arabam.com** (`GALERI`). All operational data is business-scoped. Canonical design: [`ARCHITECTURE.md`](ARCHITECTURE.md); UI reference `design/` (spec, never imported). Setup/migration notes: `SETUP.md`.

**Stack:** Vite + React 19 + TS + Tailwind v4 + Radix, React Router v8 (`basename /PilotGarage`, package `react-router`), TanStack Query v5, Supabase (EU), GitHub Pages (`deploy.yml`: `npm ci` → `npm audit --omit=dev --audit-level=high` → typecheck+build). Node locally: `/Users/baran/.local/node/bin`. Deps exact-pinned; keep `npm audit` at 0.

## Invariants (zero-mistake bar — money and RBAC live in Postgres, never client-only)

- **Money:** `NUMERIC(12,2)` server; integer kuruş client (`src/lib/money.ts`: `parseTLToKurus` accepts `850`, `1250,50`, `10.000`, `10.000,50`; one `formatTL`). Never float math.
- **Onay gate:** every money entry is born `BEKLIYOR` and hits the kasa only after **Yönetici** approves (`approve_islem(id, yöntem, komisyon)`; Muhasebe cannot approve — 044). Born-`ONAYLANDI` exceptions only: maaş (`pay_maas` + cron), sabit gider (016), tekrar kuralı (019), transfer (041), cepten (052/053). Balance is always a view over `ONAYLANDI` rows; approved/rejected rows are immutable (`islemler_immutable_guard`) — corrections are counter-entries; the only escape hatches are flagged RPCs (`app.islem_sil`, `app.onaya_geri`).
- **Ödeme yöntemi** lives on the **definition** (member maaş, sabit gider, cari hareket at tahsilat, avans/prim at creation), copied onto the işlem. Every path now carries one (054/056/064; old NULL rows backfilled to KK in 065).
- **Cari (vadeli):** cari = alacak hesabı. Borç = GELIR-tur hareket (`kasa_durumu YOK`); tahsilat = `yansit_cari_hareket` (yöntem chosen then) → BEKLIYOR kasa geliri → Onay. A kayıt with `cari_isletme_id` is vadeli (068): on TAMAMLANDI it writes a borç (dated by the **job's** tarih, 069), never a kasa geliri.
- **Roles:** `YONETICI` everything; `MUHASEBE` = Yönetici minus Onay, roles/signup, İstekler (046), İşletme Ayarları writes (047), maaş (063 — amounts hidden in UI), and **Toplam Bakiye hidden in UI** (2026-12-01); `PERSONEL` kayıt only. New signups are `PENDING`, `role NULL` → zero rows via RLS (test it).
- **Finance-only kayıt fields** (tutar/yöntem/komisyon 034, fatura 066, cari 068) are protected by BEFORE strip triggers: non-finance INSERT → defaults, UPDATE → pinned to OLD. Table owner (`auth.uid()` null) is also "non-finance" → constraint tests must run logged in as finance. Bulk automation bypasses via the transaction-local `app.harici_aktar` flag (069).
- **Automation RPCs** (`harici_is_emri_aktar`, `toplu_fatura_kes`, `toplu_fatura_iptal`) are guarded by `otomasyon_ya_da_finans`: finance, or SQL-editor/owner session (`current_setting('role')` ∈ none/postgres/supabase_admin). PostgREST always sets role authenticated/anon.
- **Timezone:** everything Istanbul; cron `21:05 UTC` = 00:05; `odeme_gunu` ≤ 28.
- **PWA:** `registerType: 'prompt'`; `UpdatePrompt` re-checks `sw.js` on `visibilitychange` + every 30 min; Ayarlar shows `Sürüm <sha>` (`__APP_VERSION__`).

## Lessons that apply everywhere (details in CHANGELOG)

- **Never edit an applied migration** — write the next number. Re-creating a function "from migration X": first `grep 'function public.<name>' supabase/migrations/*` and copy the **latest** body (039 silently dropped 030's branch). Changing a parameter list/type: `drop function` the old signature first (else an overload); prefer `int` over `smallint` params (literal `20` doesn't resolve — 070).
- **Revoking a function from clients needs `revoke … from public`** too (`from anon, authenticated` alone does nothing — 058); verify with `has_function_privilege`.
- **Read-modify-write on derived money** (borç, bakiye) needs `pg_advisory_xact_lock` per business/person (043/053/059).
- **Adding a column to a select list breaks the whole screen until the migration runs** (PostgREST 400s the query): column-adding migrations run **before** the frontend deploy; forms must show load errors, never silently empty defaults.
- **PostgREST embeds:** when two tables gain a second FK path (e.g. via `cari_hareketler`), name the FK in the embed (`cari_isletmeler!kayitlar_cari_isletme_id_fkey`). Validate a new select string against the live API (anon request: 200 vs 400).
- **1000-row cap:** Supabase silently truncates at `max_rows`. Any query that sums rows or claims a full list goes through `src/lib/sayfala.ts` `tumSayfalar` (id keyset); sort client-side (`src/lib/siralama.ts`).
- **`islemler` has no client UPDATE policy** — writes only via RPC; smoke-test constraint checks on işlemler run as owner.
- **Dark mode:** theme via CSS vars (`--seg`, `--seg-on`, `--danger-on-soft`…) in inline styles; attribute-selector overrides are fragile. Fixed-dark surfaces opt out with `data-fixed-dark`.
- **iOS:** permission prompts (geolocation, `share()`) only while the tap gesture is live — start them synchronously in the handler.

## Operations

- **Migrations run live by Claude** (owner gave full authority): built-in browser → Supabase SQL editor (`https://supabase.com/dashboard/project/ypnvhszftxbznhabdksh/sql/new`), load the file from `raw.githubusercontent.com/Galleriaun/PilotGarage/<sha>/…` into `window.monaco.editor.getModels()[0].setValue(...)`, Run, confirm Supabase's "destructive operations" dialog when the file only drops/re-creates objects, then run `rls_smoke_test.sql` (rolls back; "Success" = all PASS) and a read-only verification query. Order: SQL commit → run migration → smoke test → frontend commit/push → `gh run watch` deploy → check `Sürüm` sha in the live Ayarlar chunk.
- **Applied:** migrations **001–077** live; smoke test passes through PASS 54 live (2026-12-10); PASS 55 (077) ran in full on a local Postgres, live only as a short rolled-back check (2026-12-30). No migration-history table exists (files are pasted by hand).
- **Arabam.com:** single cari `Arabam.com` in GALERI (`1a03044f-c687-401e-bf9b-fba389c40aed`, HAFTALIK fatura, vade 17). All eksper.mobi customers with a corporate `Referans (…)` belong to it; **individual jobs (no Referans, or not paid on açık hesap — e.g. nakit boyama) are NOT imported** (owner 2026-12-07). Jobs are imported from eksper.mobi via `harici_is_emri_aktar`; daily local scheduled task `eksper-gunluk-aktarim` (20:30; push notification on any failure). Imported: 2026-12-02 490 jobs / 1.135.011 TL; 2026-12-07 catch-up 03–07.12 53 jobs / 127.800 TL; 2026-12-10 catch-up 01–02.12 + 08–10.12 86 jobs / 192.020 TL (daily task had written nothing on 08–09.12) — verified.
- **Web randevusu (071):** the Bornova Otogar site (`~/pilotgarage-site`, separate repo) posts to `web_randevu_olustur` with a server-only key (hash in `web_randevu_anahtar`); anon can call nothing else and read nothing. Randevu never creates money rows.
- **Şirket evrakları (074):** PGA/İLME/PLT evrakları private bucket `sirket-evraklari` (signed URL only — kimlik/imza içerir); finans görür/ekler, yalnızca Yönetici siler. Kaynak: WhatsApp "234 PGA / 237 İLME / 207 PLT … & Sur SMMM" muhasebe grupları (yalnızca oku, asla yazma); personel bordro/SGK evrakları eklenmez.
- **Remaining for the owner:** per-role walkthrough incl. PENDING (SPRINT4_SUMMARY.md); PWA install/offline on real iOS + Android; overnight cron check; §15 sign-off.
