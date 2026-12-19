# Learn Me app audit

Updated: 19 December 2026 (original audit: 17 December). Scope: Django project, all React frontends, APIs,
tests, seed command and docker setup. This is a working document: **Finished**
means implemented and verified in this run, **Missing** means not present, and
**Improve** means it works but has a known gap.

## One-line summary

The core product is functional end to end — public courses/store/articles
browsing, shareable product/program/course/wishlist pages, unified sign-up and
sign-in, staff workspaces for stock/store/courses/management, and a demo seed
that now covers every app. The main remaining work is cleanup (legacy apps),
consistency (site-wide sign-in modal, branding links,
bilingual data) and workflow depth (notifications, checkout from shared lists,
per-course application states).

## Finished and verified

### Platform

- Docker runtime wires Postgres, health checks, migrations, optional demo
  seeding and Gunicorn (`docker-compose.yml`, `docker/entrypoint.sh`); health
  endpoint probes the database (`StoreApp/health.py`).
- Staff hub gates non-staff users and shows live counters for applications,
  seasons, tasks and low stock (`StoreApp/urls.py`, `templates/admin_hub/hub.html`).
- Settings cover `.env`, DRF/JWT, static/media, email and LAN access
  (`StoreApp/settings.py`).

### Branding and navigation

- Visible "Courses" branding everywhere; `/courses/` is the public catalog and
  `/formations/` is kept as an alias (`StoreApp/urls.py`).
- Course cards show delivery mode: on-site / online / hybrid
  (`formations/migrations/0007_formation_delivery_mode.py`, seed modes verified
  through `/courses/api/catalog/`).
- Dark hero sections and readable staff workspaces on store, stock and courses;
  stock modal/image upload/footer buttons and quantity badges were checked in
  the browser.
- Articles visitor page no longer shows the courses callout.

### Store and sharing

- Real shareable product page at `/store/product/<id>/` with short `summary`
  on cards and full `description` on detail (`stock.0006`).
- Product cards and wishlist items link to that page; "Copy share link" works.
- Public wishlist page at `/store/wishlist/<token>/` renders owner, items,
  quantities and subtotal; seeded token is printed by the seed command.
- Sign in from both the product page and the public wishlist page opens the
  shared modal, authenticates with `demo_customer_1` / `demo12345` and returns
  to the same URL (browser-verified).
- Guest wishlist promo was removed after products are cleared from the store.

### Accounts

- One registration flow with `account_type` = `CLIENT`, `STUDENT` or `BOTH`
  (`/api/register/`), no separate client/student signup.
- Signup collects guardian phone, minor checkbox, address, city, wilaya and
  optional postal code; guardian phone required for minors.
- `AccountDetails` stores shared contact data and `/api/account/` exposes it to
  the frontends (`index/models.py`, `index/account.py`).
- Account opens `/account/`: one profile for learning/progress, application states,
  interested courses/programs, certificates, orders/invoices and wishlists.
  Consumer-only accounts have empty learning; profile reads are owner-filtered.
- Password change, login return to profile, desktop/mobile, dark mode and EN/FR/AR
  profile navigation have been browser-verified.

### Courses and programs

- Program filter by category, program summary, linked course list and shareable
  program detail page (`/courses/program/<slug>/`).
- Active/upcoming seasons shown on course and program detail pages.
- "I'm interested" works for courses and programs; program interest is stored on
  `WishlistEntry.program`.
- Program application covers every course in the program through
  `Enrollment.courses`; the apply modal lists them all.
- Course detail page uses plain-text descriptions, so no raw `<p>` tags appear.
- Parallel season groups, shared/group-specific classes, attendance/progress,
  next class, completion and certificates with online/PDF QR verification are implemented.
- Orders/quotations use separate tabs. Quotations display dynamic Valid/Invalid
  based on saved catalogue selling prices, with online/PDF QR links.

### Data, tests and deployment

- `seed_demo_data` is idempotent and now covers **every app**: accounts,
  account details, articles (published/draft/scheduled/Arabic), stock products
  (summary, low/out-of-stock, price history, audited movements), store
  customers/wishlists/carts/sales/payments/deliveries/proformas, courses and
   programs (interests, modes, drafts, 8 seasons, 16 enrollments on a fresh seed,
   parallel groups, shared/practical sessions, attendance and 2 certificates),
   combined/consumer/empty profiles, every delivery status and a second staff account.
- New quote scenarios cover unchanged prices, one changed line and an approved
  discount. `DEMO-PRICE-CHECK` can be restored from 1,100 to 1,000 DZD to regain validity.
- Seven seed regression tests pass, covering repeated-run stock/password/token
  preservation, cleanup, profile scenarios, group progress and price validity.
- `--reset` and `--clear` only remove demo-owned records. A reset ordering bug
  in product-category cleanup and a stale `/api/account/` guest assertion were
  fixed.
- Historical full-suite result on 17 December: **71 tests passing**.
  Subsequent profile/course/store checks and seed checks are described in the
  current [demo walkthrough](DEMO_DATA.md); that old count is not a current test total.
- After frontend changes the web image is rebuilt and the container recreated;
  stale Docker static assets were ruled out as a cause of old UI.

## Missing

- **No online payment.** Store sales record cash/bank/manual payments only; the
  store page states payment is arranged directly with the team.
- **No notification delivery.** No email/SMS for applications, accepted quotes,
  low stock, overdue tasks or reminders — records exist, but nobody is notified.
- **No checkout from a shared wishlist.** The public wishlist is view-only with
  a "contact the team" note; there is no "add all to cart" or guest checkout.
- **No per-course application state inside a program.** One program enrollment
  has one status and a set of courses; individual course acceptance/payment is
  not tracked separately.
- **No demo images.** Products, courses, programs and articles rely on
  placeholders because seed records carry no uploaded files.
- **No committed end-to-end browser test suite.** Ad hoc Playwright checks cover
  profiles, learning, certificates and store documents; reproducible repository
  coverage remains Django API/model tests. `FrontEnd/*/src` has no frontend test runner.
- **Self-paced courses are not offered.** The unused `FrontEnd/courses/` stub
  explicitly says "Self-paced courses are not available yet"; only instructor-led
  courses/programs are real.

## Improve

1. **Site-wide sign-in modal.** `FrontEnd/shared/SiteChrome.tsx` falls back to
   `/courses/?signin=1` when `onLogin` is not supplied. Home, articles,
   management, stock and legacy courses do not pass `onLogin`, so their "Sign
   in" link leaves the page. Store and courses use the modal. Wire one shared
   auth modal (or a global auth context) into every shell.
2. **Home links to `/formations/`.** `FrontEnd/index/src/App.tsx` still uses the
   old alias for the "Learn a practical skill" card. Point it to `/courses/`.
3. **Remove the legacy `courses` app.** `courses/` and `FrontEnd/courses/` are
   unused (empty model/admin, one template that duplicates the courses page).
    Their URLs now route to the real formations app.
4. **Resolved: `urls.W005`.** `/courses/` uses `formations`, while the legacy
   `/formations/` alias uses `formations-legacy`.
5. **Bilingual depth.** Product seed rows have empty `name_ar`; the UI offers
   FR but seeded content is mainly EN with one AR article. Add Arabic names and
   French strings if the language selector is meant to be fully usable.
6. **Stock history consistency.** `--reset` can keep a demo product that a real
   record references. Normal seeding now preserves quantities and returns stock
   for returned demo sales. Older seeded databases can retain historical
   inconsistencies; reset the disposable demo set for the fresh baseline.
7. **Long text fields.** Formation/program descriptions are plain text by
   design; if rich text is needed, sanitize HTML on write and render it safely
   instead of pasting raw markup.
8. **Catalogue empty states.** `demo_new` now covers empty profile activity, and
   `demo_customer_1` covers empty learning. Entirely empty public catalogues still
   require a database without catalogue records.
9. **Admin hub hides errors.** `StoreApp/urls.py:33-50` wraps every counter in a
   bare `except Exception` and shows `0`. Log the exception (or show a warning)
   so a broken query is not mistaken for "nothing pending".
10. **Two account surfaces.** Global `/api/register/` + `/api/account/*` and
    store-specific `/store/api/register/` + `/store/api/me/` both exist. Pick one
    contract and have the store frontend use it everywhere.
11. **Small robustness gaps.** Sale reference generation has no collision retry
    (`store/models.py:256-259`), default-address normalisation is not
    transactionally guarded (`store/models.py:92-96`), and staff-gating rules
    differ between stock/store/courses/management. Worth a consistency pass.
12. **Media serving in production.** `DJANGO_SERVE_MEDIA` defaults to true so
    Django serves uploads on LAN; move uploads to a real static host/object store
    before a hardened public deployment (`StoreApp/settings.py:157-171`).

## Legacy / can be removed

- `courses/` Django app: empty `models.py`, empty `admin.py`, one view/template.
- `FrontEnd/courses/` SPA: a stub that links back to `/courses/` and says
  self-paced courses are not available yet.
- Root `Plan.md`: stale planning artifact not referenced by runtime or deploy.
- `__pycache__`, `tests.sqlite3` and `tmp_dev.sqlite3` scratch files: keep
  untracked/cleaned; they are not features.
- Built static bundles under app `static/` directories are generated artifacts;
  always rebuild from `FrontEnd/` instead of editing them by hand.

## Step-by-step test path

Use `http://localhost:8000`. Sign in with `demo_staff` / `demo12345` for staff
screens, `demo_customer_1` / `demo12345` for customer screens, and
`demo_student_1` / `demo12345` for student screens. First run
`docker compose exec web python manage.py seed_demo_data --reset` for a clean,
predictable set.

The current detailed walkthrough and complete account list are in
[DEMO_DATA.md](DEMO_DATA.md). Start with `demo_student_1` at `/account/`.

1. **Public browsing**
   - `/` → home cards; confirm the courses card still points to the alias
     (known improvement item).
   - `/courses/` → published courses and programs, delivery-mode badges.
   - `/courses/?view=programs` → category filter, 2 programs, "I'm interested"
     buttons and "View program" links.
   - `/courses/program/electronics-technician-starter/` → 3 courses, program
     fee, active season, apply modal listing all 3 courses.
   - `/courses/formation/electronics-basics/` → plain-text description, kit,
     seasons, interest button.
   - `/articles/` → published articles only; no courses callout on detail.
2. **Store public pages**
    - `/store/` → 10 available products on a fresh seed (the out-of-stock one is hidden by the
     "available only" filter), summaries on cards, low-stock badge.
    - Product URL printed by the seed → summary + full description, reference, stock, share
     button. Click "Sign in" → `demo_customer_1` → stays on the product page.
   - Open the guest wishlist URL printed by the seed command → 2 products,
     3 items, subtotal; click a product name → product page; click "Sign in"
     while signed out → returns to the wishlist.
3. **Customer account**
   - `/store/` while signed in → cart (3 items), wishlists, orders, account.
   - `/api/account/` → roles and address/guardian fields for the signed-in user.
4. **Staff workspaces**
    - `/stock/` → blocks, sub-blocks, categories, 11 products, audited stock
     movements, price history; open create/edit modal and check dark-mode
     image upload and footer buttons.
   - `/store/?workspace=1` → sales, payments, deliveries, proformas, customers,
     carts and wishlists across the seeded status matrix.
    - `/courses/?workspace=1` → programs, courses, teachers, seasons/groups, 16
     enrollments, payments, class sessions and attendance.
    - `/management/` → 8 tasks (overdue/group/completed/private) and 5 reminders.
   - `/admin/` → dashboard counts; `/admin/django/` → users, groups, models.
5. **API smoke check**
   - Public: `/api/account/`, `/courses/api/programs/`, `/courses/api/catalog/`,
     `/store/api/products/`, `/articles/api/articles/`.
   - With a bearer token from `/api/token/`: `/courses/api/enrollments/`,
     `/courses/api/seasons/`, `/store/api/sales/`, `/store/api/proformas/`,
     `/stock/api/stock-updates/`, `/management/api/tasks/`.
6. **Safety re-run**
   - `python manage.py seed_demo_data` → "0 created, N already present".
   - `python manage.py seed_demo_data --clear` on a throwaway copy → demo
     records gone, real records untouched.
   - `python manage.py test` → 71 tests pass.

## Known expected output

- `urls.W005 URL namespace 'formations' isn't unique` appears on every system
  check because the same app is mounted at `/courses/` and `/formations/`.
  Expected until improvement item 4 is done.
- The default demo password warning is printed by the seed command. Expected on
  a throwaway demo database.
