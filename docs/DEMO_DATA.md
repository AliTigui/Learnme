# Demo data and testing walkthrough

`seed_demo_data` provides a connected test dataset for Learn Me: public discovery,
account profiles, school operations, shopping, stock, articles and staff work.
It includes both populated and empty accounts, successful workflows and
rejected/cancelled/returned examples.

## Load the data

From the repository root:

```bash
# Deploy the current command and add missing demo scenarios.
docker compose up -d --build web
docker compose exec web python manage.py seed_demo_data

# Rebuild the reserved demo dataset with fresh dates and default states.
docker compose exec web python manage.py seed_demo_data --reset

# Remove the demo dataset.
docker compose exec web python manage.py seed_demo_data --clear
```

With a local Python environment, use `python manage.py seed_demo_data` with the
same options after `python manage.py migrate`.

Optional startup seeding is controlled by `LOAD_DEMO_DATA=true` in `.env`.
Leave it false when you want your manual workflow changes to survive restarts.
If enabled, cleared examples will be created again on the next startup.

### Repeat, reset and password behaviour

- Normal seeding reuses reserved demo keys and adds missing scenarios. It does
  not duplicate transactions or certificates. Existing passwords, catalogue
  prices, stock quantities and certificate/document URLs are retained.
- It **does normalise selected demo fields**, including enrollment status,
  course membership/group assignments, season status and course descriptions.
  It is not a no-op after manually editing those examples.
- Dates are relative to the **creation** day. Normal seeding keeps existing
  dates; use `--reset` when you need fresh application windows and next classes.
- `--reset` recreates demo records, passwords and document tokens. Old demo
  certificate, invoice and quotation links will no longer identify the new rows.
- `--clear` and `--reset` are mutually exclusive. Neither flushes the database.
- Reserved usernames, `DEMO-*` product references, `Demo · …` names, catalogue
  slugs listed in the command and `Demo seed` transaction markers identify the
  demo set. Use different keys for your own records. Personal activity under
  demo accounts is disposable during cleanup.
- Shared objects still referenced outside the demo set are retained and reported.
  For example, a non-demo student's application keeps its demo season/course.
  Existing shared taxonomy is kept while other content uses it.

See [DATA_PERSISTENCE.md](DATA_PERSISTENCE.md) for database backup commands.

## Accounts

New demo accounts use **`demo12345`**, unless `--password` or `DEMO_PASSWORD`
supplies a different value. Existing accounts keep their passwords.

| Username | Purpose |
| --- | --- |
| `demo_admin` | Superuser; user/group administration and below-cost price approval |
| `demo_staff` | School and shop staff; member of both demo teams |
| `demo_staff_other` | Second staff member; shop-team membership, own task and private reminder |
| `demo_student_1` | **Start here:** combined student/customer profile, minor/guardian details, applications, interests, 50% current course, completed course/certificate, orders, quotations, cart and multiple wishlists |
| `demo_student_2` | Student with evening-group learning, paid/confirmed applications and a certificate |
| `demo_student_3` | Student with pending, withdrawn and left-course examples; an application awaiting group assignment |
| `demo_customer_1` | Individual customer with shopping activity and **empty learning sections** |
| `demo_customer_2` | Company customer, in-store orders, private wishlist and historical quotations |
| `demo_new` | Both roles, **no activity**; use for first applications, wishlist creation and first checkout |

```bash
docker compose exec web python manage.py seed_demo_data --password "your-test-password"
# Change an existing account's password without rebuilding its records:
docker compose exec web python manage.py changepassword demo_student_1
```

The command prints actual product, guest-wishlist, invoice, quotation and
certificate URLs. Product IDs and signed/UUID tokens depend on the database;
do not assume product ID `1`.

## 1. Account and profile

Sign in as `demo_student_1`, then click **Account**, or open `/account/`.

| Profile section | What to check |
| --- | --- |
| Overview | Current-course, application, certificate and order counters |
| My learning | Arduino & Sensors at 50%; Morning group; tomorrow's practical class; attendance; completed Electronics Basics at 100% |
| Certificates | On the completed course, open **View certificate**, its visible URL, or **Download certificate**; the PDF QR opens the same verification page |
| Applications | Filter by status; check season/group information and included courses for program applications |
| Interested courses | Saved course and program links |
| Orders | Paid and unpaid pickup orders; invoice View/Download links |
| Wishlists | Public learning kit, private project containing low/out-of-stock items, and an empty list |

Also test direct links such as `/account/?section=learning`, browser Back,
refresh, password changes, signing out, mobile width, dark mode, and EN/FR/AR.
Use a second browser/private window to compare accounts without sharing sessions.

`demo_customer_1` must show orders/wishlists but no learning activity.
`demo_new` starts with empty activity sections. Signing in from `/account/`
returns to the profile. An anonymous request to `/api/account/profile/` is denied.

## 2. Courses, applications, groups and teaching

Public catalogue: `/courses/`. Staff workspace: `/courses/?workspace=1`.

- Three published courses cover **on-site, hybrid and online** delivery; a draft
  course and draft program are visible to staff only.
- Published program `/courses/program/electronics-technician-starter/` includes
  Electronics Basics, Arduino & Sensors, and Soldering & Repair.
- Course `/courses/formation/electronics-basics/` has an upcoming intake:
  its **Morning group is full**, while Evening has available places.
- Eight seasons include open, started, completed, draft, cancelled, program,
  price-override and full-intake examples. An application cannot be submitted
  to a draft, full, cancelled or already-started intake.
- Use `demo_new` to express interest and apply to the upcoming Evening group or
  a published program. Program enrollment includes every course at the program fee.
- Existing enrollments cover all eleven application states: applied, contacted,
  selected, payment pending, entrance paid, confirmed, in progress, completed,
  rejected, withdrawn and left before completion.
- Payment examples include unpaid, below-entrance partial, entrance-paid and
  fully paid balances; staff can record another installment or the remaining balance.
- The current Arduino season has **Morning and Evening practical groups**, each
  with its own session numbers, teacher, attendance and next class. Shared lectures
  count for both groups. The two students must not see the other group's practicals.
- Attendance includes present, absent, late and excused. Planned classes are
  separate from completed classes. Teacher-hour totals count each completed class
  once, not once per student.
- In **Seasons**, change group assignments and review certificates. To test a
  new completion, finish the remaining classes with an actual teacher/hours and
  dates no later than today, then confirm completion and issue the certificate.
- Course component kits contain required and optional products; review per-student
  quantities and the staff season requirement totals.

Two certificates are already issued. They are verifiable without login and
remain at the same URL across ordinary seed runs.
`/formations/` remains an alias for `/courses/`.

## 3. Store, invoices and quotation validity

Customer documents: `/store/?account=1`.
Quotation tab: `/store/?account=1&documents=quotations`.
Staff workspace: `/store/?workspace=1`.

- Orders cover confirmed, completed, cancelled and returned; payments cover
  unpaid, partial, paid and refunded. Some orders have earlier dates for testing
  date filters, totals, item counts and sorting.
- Pickup orders require no delivery address. Delivery examples include a fee
  and **every delivery status**: pending, ready, shipped, in transit, delivered,
  returned, failed and cancelled.
- Check invoice **View / Download**, anonymous signed URLs and PDF QR codes.
- An active cart is ready for checkout; checked-out and abandoned carts provide
  historical states. Use `demo_new` to test an empty cart, then add items.
- Multiple wishlists demonstrate public/private access, quantities, empty lists,
  and guest sharing. The seed prints the guest wishlist URL.

### Price-based quotations

Log in as `demo_customer_1` and switch between **Orders** and **Proforma quotations**.
Staff can identify each quotation by its `Demo seed · …` note.

| Scenario note | Initial result |
| --- | --- |
| `price-valid` | Valid; both saved catalogue prices match |
| `price-invalid` | Invalid; one of two lines has changed |
| `approved-discount` | Valid despite an approved discount; belongs to `demo_student_1` |

For the invalid example, find product **`DEMO-PRICE-CHECK`** in the staff store:

1. Its current selling price is **1,100 DZD**; the quotation saved **1,000 DZD**.
2. Open the quotation online and download its PDF; both show Invalid.
3. Change the selling price to **1,000 DZD**.
4. Refresh documents or return focus to the account page: the quotation becomes
   Valid. Reopen/download it to check the updated status.
5. Change the price back to **1,100 DZD**: it becomes Invalid again.

Changing purchase cost alone does not affect validity. Approved discounts compare
against the saved **catalogue** price, not the discounted final price.
The PDF records validity at download time; its QR opens the live check.
Invalid quotations cannot convert to orders; converted quotations cannot convert twice.

Older draft/issued/accepted/expired/converted database examples remain to test
compatibility. The customer/staff UI exposes **only Valid or Invalid**; legacy
workflow status and expiry dates do not decide price validity.

## 4. Stock and pricing

Open `/stock/` as staff:

- Blocks, subblocks, category/subcategory trees, coordinates and references.
- Eleven products include normal stock, **`DEMO-LOWSTOCK` = 3**,
  **`DEMO-OUTSTOCK` = 0**, and the dedicated quotation-price example.
- Product summaries and Arabic summaries support catalogue and language tests.
- Ledger examples include IN, OUT and ADJUSTMENT; returned sales add stock back.
- Price-history rows and staff price edits support the purchase/selling-price workflow.
- Try a below-cost price as staff (rejected), then as `demo_admin` (allowed).
- Normal seeding preserves manually changed stock and prices rather than restoring
  opening quantities. Use stock movements for corrections or reset the demo set.

## 5. Articles and team work

| Area | Scenarios |
| --- | --- |
| `/articles/` | Published EN/AR/bilingual articles, Arabic-only fallback, rich text, related articles, category/tag filters |
| Article staff editor | Draft and future-scheduled article, edit/publish, category/tag creation |
| `/management/` | Individual/group tasks, overdue/upcoming/completed tasks, private reminders |
| `demo_staff_other` | Sees shop-team work and its own task; compare against the first staff account's private task/reminder |
| `demo_admin` | Team/group membership management and access to staff assignments |
| `/admin/`, `/admin/django/` | Workspace hub and database administration |

The command does not create uploaded image files. Empty-image placeholders are
included; upload your own images through the editor/product/course forms to test
media storage.

## Automated verification

```bash
docker compose exec web python manage.py check
docker compose exec web python manage.py test index.tests.SeedDemoDataTests --noinput
```

The seed regression tests cover scenario presence, profile isolation, group-specific
progress, certificate links, all application/delivery/payment states, changed-price
invalidation/restoration, repeated-run stock/password/token stability, reset and
cleanup preserving unrelated records.

On a fresh seed there are **9 named users, 11 products, 4 courses, 3 programs,
8 seasons, 10 groups, 16 enrollments, 2 certificates, 11 class sessions,
13 orders and 8 quotations**. Existing older demos or manual testing can increase
these counts; use `--reset` for the exact fresh baseline.
