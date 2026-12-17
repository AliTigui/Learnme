# Demo data

`seed_demo_data` fills every part of Learn Me with realistic sample records so
you can preview public pages and staff workspaces without entering data by hand.
It covers accounts, articles, warehouse stock, store orders, courses/programs,
classes, attendance and the office task list.

The command is **idempotent**: running it again skips records that already exist.
It never overwrites real records and never wipes the database. Demo-owned fields
that newer features added (product summaries, delivery modes, account details,
etc.) are backfilled automatically.

## Quick start

### With Docker

Add this to `.env`:

```dotenv
LOAD_DEMO_DATA=true
```

Then start or restart the site:

```bash
docker compose up --build -d
docker compose logs -f web
```

The entrypoint runs `migrate`, then `seed_demo_data`, then Gunicorn. On later
starts the command only fills in anything that is missing.

To seed an already-running container without restarting it:

```bash
docker compose exec web python manage.py seed_demo_data
```

### With plain Python

```bash
export DJANGO_SECRET_KEY=local-dev-secret
export DATABASE_URL=sqlite:///db.sqlite3   # or your PostgreSQL URL
python manage.py migrate
python manage.py seed_demo_data
python manage.py runserver_lan
```

`runserver_lan` binds to `0.0.0.0:8000` so other devices on the same Wi-Fi can
open the site. See [LAN_ACCESS.md](LAN_ACCESS.md).

## Demo sign-in accounts

All demo accounts use the same password. The default is `demo12345`.

| Username | Role | What it unlocks |
| --- | --- | --- |
| `demo_admin` | Superuser | Django admin, groups, everything |
| `demo_staff` | Staff | All staff workspaces (stock, store, courses, management) |
| `demo_student_1` | Student | Minor account with guardian phone, applications, course/program interests |
| `demo_student_2` | Student | Confirmed enrollment, program interest |
| `demo_student_3` | Student | Pending applications |
| `demo_customer_1` | Customer | Cart, public wishlist, delivered and returned orders |
| `demo_customer_2` | Company customer | In-store sales, private wishlist, proformas |

Set a different password when seeding:

```bash
python manage.py seed_demo_data --password "a-better-demo-password"
# or
DEMO_PASSWORD="a-better-demo-password" python manage.py seed_demo_data
```

If an account already exists, the command leaves its password and roles
unchanged. Use `--reset` (described below) to delete and recreate the demo
accounts, or change the password normally:

```bash
docker compose exec web python manage.py changepassword demo_staff
```

> These are **demo** accounts with a known default password. Use `--clear` before
> putting a database with demo data on a public network, or at least change the
> passwords.

## What gets created

| Section | Demo-owned sample records |
| --- | --- |
| Accounts | 7 users with shared `AccountDetails` (address, city, wilaya); one minor with a guardian phone; 2 staff groups |
| Articles | 2 categories, 5 tags, 6 articles: published EN/AR/bilingual, a staff draft and a future-dated scheduled article |
| Stock | 2 blocks, 5 sub-blocks, 3 parent + 6 child product categories, 10 products (all with `summary`/`summary_ar`), 1 low-stock and 1 out-of-stock product, 1 price-history row, audited opening and sales stock movements |
| Store | 2 customer profiles (individual and company), 3 contacts/addresses, 3 wishlists (public customer, public guest, private), 3 carts (active, checked out, abandoned), 6 sales, mixed payments, 3 deliveries and 5 proformas covering draft/issued/accepted/expired/converted states |
| Courses | 2 categories, 3 tags, 2 teachers, 3 programs (1 draft), 4 courses (1 draft), on-site/hybrid/online modes, course kits, 2 published program detail pages, course and program interests |
| Classes | 8 seasons covering open/started/completed/draft/cancelled, 17 enrollments across all workflow statuses, 9 formation payments, 7 class sessions, 10 attendance records and status history; program enrollments include every related course |
| Management | 7 tasks (completed, overdue and group-owned variants) and 4 reminders (including a completed one) |

Dates are relative to the day you run the command, so open seasons and class
sessions stay meaningful. The in-progress season has completed past sessions and
future sessions; the scheduled article stays hidden from visitors until its date.

After a successful seed the command prints the shareable guest wishlist URL plus
the canonical course, program and product links.

## Browse the sample data

After starting the site:

| Page | Address |
| --- | --- |
| Home | `http://localhost:8000/` |
| Courses (catalogue and programs) | `http://localhost:8000/courses/` |
| Programs only | `http://localhost:8000/courses/?view=programs` |
| Program detail | `http://localhost:8000/courses/program/electronics-technician-starter/` |
| Course detail | `http://localhost:8000/courses/formation/electronics-basics/` |
| Courses staff workspace | `http://localhost:8000/courses/?workspace=1` |
| Store | `http://localhost:8000/store/` |
| Product detail | `http://localhost:8000/store/product/1/` |
| Shared guest wishlist | URL printed by the seed command |
| Store staff workspace | `http://localhost:8000/store/?workspace=1` |
| Stock workspace | `http://localhost:8000/stock/` |
| Articles | `http://localhost:8000/articles/` |
| Management | `http://localhost:8000/management/` |
| Staff hub | `http://localhost:8000/admin/` |
| Django admin | `http://localhost:8000/admin/django/` |

`/formations/` remains as an alias for `/courses/`. Sign in with `demo_staff`
for staff screens. Use `demo_admin` for Django admin and group management.
Student and customer accounts show the non-staff views.

## Repeat safely

```bash
# Create anything that is missing; leave existing records alone.
python manage.py seed_demo_data

# Delete only the demo records this command owns, then recreate them.
python manage.py seed_demo_data --reset

# Delete only the demo records and stop (do not recreate).
python manage.py seed_demo_data --clear
```

What `--reset` and `--clear` will and will not delete:

- They target specific demo keys: `demo_*` accounts, `DEMO-*` product references,
  known article slugs, known course/program slugs, known season/task/reminder
  names, and sales/proformas carrying the `Demo seed` marker.
- They never drop tables, flush the database, or delete real records.
- Shared taxonomy (categories, tags, blocks) is only removed when no remaining
  record uses it.
- If a real sale, cart or formation still references a demo product or block,
  that demo object is kept and a warning is printed. Delete or reassign the real
  reference first if you want a full cleanup.

`--reset` is useful while designing the UI: it restores a predictable sample set
without touching your own data.

## Check the result

From a shell:

```bash
docker compose exec web python manage.py shell -c "
from django.contrib.auth import get_user_model
from index.models import AccountDetails
from articles.models import Article
from stock.models import Product, Stock_Update
from store.models import Sale, Proforma, Wishlist
from formations.models import Formation, Program, Season, Enrollment
from management.models import Task, Reminder
print('users', get_user_model().objects.filter(username__startswith='demo_').count())
print('account details', AccountDetails.objects.count())
print('articles', Article.objects.count())
print('products', Product.objects.count(), 'stock movements', Stock_Update.objects.count())
print('sales', Sale.objects.count(), 'proformas', Proforma.objects.count(), 'wishlists', Wishlist.objects.count())
print('programs', Program.objects.count(), 'courses', Formation.objects.count())
print('seasons', Season.objects.count(), 'enrollments', Enrollment.objects.count())
print('tasks', Task.objects.count(), 'reminders', Reminder.objects.count())
"
```

On a clean demo database you should see at least 7 demo users, 7 account
details, 6 articles, 10 products, 16 stock movements, 6 sales, 5 demo proformas,
3 programs, 4 courses, 8 seasons, 17 enrollments, 7 tasks and 4 reminders.
Counts can be higher if you added your own records; the seed never deletes them.

## Notes

- Demo records do not include image files. Interfaces use their normal
  empty-image placeholders; upload an image through the staff screens if you want
  to test media handling.
- Full course/program descriptions are plain text. The public pages render them
  as text, not raw HTML.
- Demo sales deduct stock through the audited stock ledger, so stock screens and
  sale receipts agree. The seed also restores opening-stock history for products
  that already existed.
- The demo password warning is printed whenever the default password is used.
  That is expected on a throwaway demo database.

## Uninstall the demo data

```bash
python manage.py seed_demo_data --clear
```

This leaves schema, real accounts, real catalogue records and uploads untouched.
