# Learn Me

Learn Me is the working system for the school and the electronics shop. One site covers the public catalogue, student enrollment, the shop, the warehouse, and the staff task list.

Staff are Django users with the staff flag. Students and shop customers are normal accounts. The first administrator is created from `.env` when the Docker container starts.

## User stories

### Visitor

- As a visitor, I want to browse formations and programs, so I can see what the school teaches and what it costs.
- As a visitor, I want to open one formation or program, so I can read the description, the price, and the entrance fee before I apply.
- As a visitor, I want a stable share link for every article, product, formation and program, so I can send one item to someone else.
- As a visitor, I want to switch between a light and dark interface, so the site is comfortable day or night.

### Student

- As a student, I want to create an account with my phone and email, so the school can contact me.
- As a student, I want to apply to an open season, so I can reserve a place in a formation or a program.
- As a student, I want to pay the entrance fee first and the rest later, or pay the full price at once, so I can hold my place without leaving in the middle of the course.
- As a student, I want to see my applications, payments, and attendance, so I know where I stand.
- As a student, I want one profile showing my interested courses, group progress,
  next class and completed courses, with certificates I can view or download.

### School staff

- As school staff, I want to publish formations and group them into programs, so the catalogue stays accurate.
- As school staff, I want to set an entrance fee on each formation or program, so a student has to commit before the season starts.
- As school staff, I want to open a season with dates and a student limit, so I control when a class runs.
- As school staff, I want to filter applications, seasons, students, and attendance by formation, so I can work on one class at a time.
- As school staff, I want to move an application through contact, selection, entrance fee, confirmation, class, completion, rejection, or leaving, so the record matches the real conversation.
- As school staff, I want to record payments and see totals for a time range, so I know what was collected.
- As school staff, I want to take attendance for a session and export the lists, so the office can act on the data.

### Shop customer

- As a customer, I want to register as a person or a company, so the shop has my phone and address.
- As a customer, I want several named wishlists with product quantities, so I can plan different projects separately.
- As a customer, I want a public link to a wishlist, so anyone can see the products, quantities, prices and total without an account.
- As a customer, I want to browse products, save a wishlist, and check out a cart, so I can buy components.
- As a customer, I want to see my orders, payments, and deliveries, so I know what is still open.
- As a customer, I want my orders and wishlists in my profile, and separate order/
  quotation tabs with live price validity and online/PDF QR links.

### Shop staff

- As shop staff, I want to sell in person or for delivery, so stock leaves the warehouse only when a sale is real.
- As shop staff, I want to record a payment, complete or cancel a sale, and follow a delivery, so the order does not get lost.
- As shop staff, I want to issue a proforma, so a company can approve a price before buying.

### Warehouse staff

- As warehouse staff, I want to organize products into blocks and sub-blocks, so each part has a place.
- As warehouse staff, I want to group products by catalogue category, so I can filter what a product is separately from where it is stored.
- As warehouse staff, I want every quantity change to be a stock-in, stock-out, or adjustment, so the count has a history.

### Office

- As a staff member, I want tasks assigned to me or to my group, so I see only the work that is mine.
- As a staff member, I want private reminders, so my own list stays hidden from other staff.
- As a superuser, I want to create tasks for a person or a group, so the team has an owner and a deadline.
- As an administrator, I want one admin account for users and the database, so I can correct a record when the screens are not enough.

## Sitemap

| Address | Who opens it | What it is |
| --- | --- | --- |
| `/account/` | Signed-in users | Unified profile: applications, interests, learning, certificates, orders and wishlists |
| `/formations/` | Visitors, students, school staff | Alias of the courses catalogue and workspace |
| `/store/` | Customers and shop staff | Shop |
| `/stock/` | Warehouse staff | Inventory, product categories, and block/subblock management |
| `/management/` | Staff | Tasks, reminders and superuser-managed groups |
| `/admin/` | Staff | Workspace hub; database administration is at `/admin/django/` |
| `/courses/` | Visitors, students, school staff | Course/program catalogue, learning account and school workspace |
| `/articles/` | Visitors and editors | Journal and rich-text editorial studio |
| `/exports/` | Staff and superusers | Export Center: real `.xlsx` datasets, bundles, full-database exports and JSON backups |

Sign-in for the school and the shop uses `/api/token/`. A new token is issued at `/api/token/refresh/`.

| API | What staff and customers do there |
| --- | --- |
| `/courses/api/` | Catalogue, programs, seasons/groups, applications, progress, certificates, payments and attendance |
| `/api/account/profile/` | Authenticated user's combined school and store activity |
| `/api/account/password/` | Change the signed-in user's password |
| `/formations/api/students/register/` | Student registration |
| `/store/api/` | Products, cart, checkout, sales, payments, deliveries, proformas |
| `/stock/api/` | Blocks, product categories, products, and stock updates |
| `/management/api/` | Tasks, reminders, groups, and staff accounts |

Uploaded images are served from `/media/`.

## Languages and staff setup

The shared EN/FR/AR selector follows users across all seven apps and the admin hub.
French translates every interface string (navigation, forms, catalogues, staff
workspaces and validation messages); user-authored names, descriptions and
articles retain their supplied English/Arabic content. Django admin uses its
native language support.

- **Stock → Manage blocks & subblocks**: create/edit/delete storage locations.
- **Formations → Catalogue → Categories & tags**: manage visitor filter options.
- **Formations → Teachers & hours → Teacher directory**: add/edit/archive teachers.
- **Catalogue → Responsible teachers**: assign formation responsibility.
- **Attendance → Teacher & teaching hours**: save actual teacher, hours and completion.
- **Teachers & hours**: review classes and whole-filter hour totals by teacher/date.
  Only completed classes count, once per class, regardless of student numbers.
- **Management → Manage groups**: superusers manage team names and staff membership.
- **Article editor**: create categories and tags alongside the article.

After upgrading, run `python manage.py migrate` for the teacher/session fields.
Build each frontend with `npm ci && npm run build` from its directory, then run
`python manage.py collectstatic --noinput`. Backend checks: `python manage.py test`.

## Sharing, filters and appearance

- **Share links**: every article (`/articles/<slug>/`), product
  (`/store/product/<id>/`), formation (`/formations/formation/<slug>/`) and
  program (`/formations/program/<slug>/`) has a permanent public address. The
  cards and detail pages include a share button that copies the link.
- **Wishlist sharing**: each customer can keep several named wishlists. The
  share button creates a public address
  (`/store/wishlist/<token>/`) that shows products, quantities, prices and the
  total to anyone, even without an account. Wishlists can also be marked private.
- **Article discovery**: the library loads a first page of articles, then offers
  “load more”. Category and tag filters are searchable multi-selects, support
  inline creation in the editor, and the manager can filter by the same values.
- **Shop and warehouse filters**: products carry a top-level category and an
  optional subcategory; visitors can filter the shop by either. Staff create,
  edit and delete blocks, sub-blocks, categories, subcategories and products in
  modal dialogs, and can filter products by block/sub-block as well.
- **Dark mode**: the header toggle switches between light and dark, remembers the
  choice in `localStorage` (`learnme:theme`), and applies the same theme across
  all seven apps. Visitors who never choose a theme follow their operating
  system preference.
- **Learning**: seasons have parallel groups and shared/group-specific classes.
  Students see progress, attendance, next class and completed-course certificates.
  Certificate pages and PDFs share a permanent verification URL and QR code.
- **Quotations**: Valid means every saved catalogue selling price still matches.
  Any difference makes a quotation Invalid; restoring the original prices makes
  it Valid again. Discounts, old workflow statuses and expiry dates do not change
  that rule. PDFs show the download-time status and link to the live check.

## App guides

| App | Django | Vite |
| --- | --- | --- |
| Home/accounts | [index](index/README.md) | [index](FrontEnd/index/README.md) |
| Formations | [formations](formations/README.md) | [formations](FrontEnd/formations/README.md) |
| Stock | [stock](stock/README.md) | [stock](FrontEnd/stock/README.md) |
| Store | [store](store/README.md) | [store](FrontEnd/store/README.md) |
| Articles | [articles](articles/README.md) | [articles](FrontEnd/articles/README.md) |
| Management | [management](management/README.md) | [management](FrontEnd/management/README.md) |
| Courses | [courses](courses/README.md) | [courses](FrontEnd/courses/README.md) |

[Project configuration](StoreApp/README.md) explains shared Django responsibilities.


## Excel & full-database exports

Open **Export Center** at `/exports/` (linked in staff navigation across apps).
Exports are also available directly inside workspaces via **Export Excel** buttons
(filtered on-screen tables export exactly the rows you see).

- **Single datasets** (`/exports/xlsx/<key>/`) — 31 curated datasets (courses,
  students, applications, classes, attendance, payments, products, stock
  movements, sales, customers, deliveries, quotations, tasks, reminders, articles,
  and more) as styled `.xlsx` files with frozen headers, auto-filters, number/date
  formats, formula-injection protection, and multi-table sheets flattened cleanly.
- **Custom bundles** (`/exports/bundle.xlsx?datasets=...`) — combine up to 12
  datasets into one workbook (one sheet per dataset, flattened extra tables
  appended).
- **Full database workbook** (`/exports/full/database.xlsx`) — every table in one
  `.xlsx` (`Overview` sheet first). Staff and superusers can download this; it never
  includes password hashes, sessions, or auth tokens.
- **Account/worker datasets and JSON backup — superuser only**: `accounts.users`,
  `team.workers`, `team.worker_payments`, and `/exports/full/database.json`
  (Django `dumpdata` including password hashes so `loaddata` restores accounts) are
  restricted to superusers. They are hidden from staff catalogs, return `403` on
  direct staff requests, and are silently omitted from staff bundles (a bundle of
  only forbidden datasets returns `400`).

Access requires a staff account (session cookie or JWT Bearer token); anonymous
HTML requests redirect to login and anonymous API calls return `401` JSON.
Downloads are generated on the fly in memory with `Content-Disposition: attachment`
and `Cache-Control: private, no-store` — nothing is written to disk, and export
events are recorded in the server logs.

To restore a full JSON backup into an empty migrated database:

```bash
docker compose exec -T web python manage.py loaddata /path/to/backup.json
```

## Operations guides

- [Data persistence](docs/DATA_PERSISTENCE.md) — where the database and uploads
  live, which commands are safe, and how to back up and restore them.
- [Demo data](docs/DEMO_DATA.md) — fill every section with sample articles,
  products, blocks, formations, classes, tasks and customers.
- [LAN and hotspot access](docs/LAN_ACCESS.md) — open the site from phones and
  other computers on the same Wi-Fi or hotspot.

## Run it

Docker runs the site and PostgreSQL. Nginx is not used.

```bash
sudo apt install docker.io docker-compose-v2
sudo usermod -aG docker "$USER"
cp .env.example .env
```

Put a real `DJANGO_SECRET_KEY`, `DJANGO_SUPERUSER_PASSWORD`, and `POSTGRES_PASSWORD` in `.env`. Then open a new terminal and start the site:

```bash
docker compose up --build
```

Open `http://localhost:8000/formations/`.

From another device on the same Wi-Fi or hotspot, open
`http://<this-computer-lan-ip>:8000/formations/`. The Compose port is published
on all interfaces and `.env.example` already allows LAN hosts; see
[LAN and hotspot access](docs/LAN_ACCESS.md) for finding the IP, firewall rules
and troubleshooting.

PostgreSQL data lives in the named Docker volume `storeapp_pgdata` and uploads
live in the named volume `storeapp_media`, so rebuilding the image, running
migrations, or running `docker compose down` keeps them. A named media volume
also lets the container (uid 1000) write uploads without host permission
problems. Only `docker compose down -v` deletes the volumes. See
[Data persistence](docs/DATA_PERSISTENCE.md) for the safe update workflow and
backup/restore commands.

### Going to production (HTTPS)

`https://learnme.prod.page` uses the same Docker image. Terminate TLS at your
platform or reverse proxy (Caddy, Nginx, Traefik, or cloud load balancer) and
forward requests to Gunicorn with `X-Forwarded-Proto: https`. Set in the server's
`.env`:

```dotenv
DJANGO_DEBUG=false
DJANGO_SECRET_KEY=<64+ random characters>
DJANGO_ALLOWED_HOSTS=learnme.prod.page
DJANGO_CSRF_TRUSTED_ORIGINS=https://learnme.prod.page
DJANGO_LAN_ACCESS=false
DJANGO_USE_HTTPS=true
DJANGO_SECURE_SSL_REDIRECT=true
LOAD_DEMO_DATA=false
```

`DJANGO_USE_HTTPS=true` enables `SECURE_PROXY_SSL_HEADER`, secure session/CSRF
cookies, HTTPS redirect (with `healthz/` exempted so the container healthcheck
keeps working over internal HTTP), and HSTS. Loopback hosts `127.0.0.1` and
`localhost` stay in `ALLOWED_HOSTS` for health checks only.

Before exposing a public server:

1. Replace `DJANGO_SECRET_KEY`, `POSTGRES_PASSWORD`, and `DJANGO_SUPERUSER_PASSWORD`
   with strong unique secrets. `DJANGO_SUPERUSER_PASSWORD` only applies on first
   creation — change an existing admin password with `docker compose exec web python manage.py changepassword admin`.
2. Never run demo accounts on a public production site. Demo `demo_*` accounts use
   the shared password `demo12345`. If you seeded staging, either run
   `python manage.py seed_demo_data --clear` or change every demo password and set
   `LOAD_DEMO_DATA=false` before going live.
3. If a reverse proxy runs on the same host, bind Compose to loopback only
   (`ports: ["127.0.0.1:8000:8000"]`) and set `FORWARDED_ALLOW_IPS=127.0.0.1` so
   external clients cannot reach Gunicorn directly or spoof `X-Forwarded-Proto`.
4. Confirm `python manage.py check --deploy` reports no warnings other than ones
   you intentionally disabled (e.g. `DJANGO_SECURE_SSL_REDIRECT` on HTTP LAN setups).

### Sample data

To seed a running site for manual testing:

```bash
docker compose exec web python manage.py seed_demo_data
```

For optional automatic seeding on startup, set this in `.env`:

```dotenv
LOAD_DEMO_DATA=true
```

Then `docker compose up --build`. The idempotent seed command runs after
migrations and creates sample content for every section without duplicating
records on restart. It adds missing scenarios and normalises selected demo fields;
passwords, catalogue prices, stock ledger changes and document tokens are retained.
To rebuild or remove the reserved demo samples:

```bash
docker compose exec web python manage.py seed_demo_data
docker compose exec web python manage.py seed_demo_data --reset
docker compose exec web python manage.py seed_demo_data --clear
```

New accounts use `demo12345` unless `--password` or `DEMO_PASSWORD` is provided.
Existing passwords are not changed.

| Start with | Test |
| --- | --- |
| `demo_student_1` | Full `/account/` profile: learning, certificate, applications, interests, orders and wishlists |
| `demo_customer_1` | Shopping-only profile, empty learning, Valid/Invalid quotations |
| `demo_new` | Empty profile, first course application, first wishlist and first checkout |
| `demo_staff` / `demo_staff_other` | School/store operations and private/group task differences |
| `demo_admin` | Administration, team membership and below-cost approval |

The seed prints real document and product URLs. See [Demo data](docs/DEMO_DATA.md)
for every account, scenario walkthrough, price-change exercise and reset semantics.

### Local Python (without Docker)

Create a `.env` with `DJANGO_SECRET_KEY` and either PostgreSQL settings or a
local SQLite URL, then run:

```bash
export DATABASE_URL=sqlite:///db.sqlite3
python manage.py migrate
python manage.py seed_demo_data       # optional sample content
python manage.py runserver_lan        # listens on 0.0.0.0:8000
```

`runserver_lan` is the LAN equivalent of `python manage.py runserver`; it makes
the site reachable at `http://<this-computer-lan-ip>:8000/`. See
[LAN and hotspot access](docs/LAN_ACCESS.md).

The application exposes `GET /healthz/`, which returns `200` only when Django can reach PostgreSQL. Compose uses it to decide when the web container is healthy.

### Database

The app uses PostgreSQL. Configure it with either:

- `DATABASE_URL=postgresql://user:password@host:5432/database?sslmode=require`, or
- the individual `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_HOST`, and `POSTGRES_PORT` variables.

`DJANGO_DB_CONN_MAX_AGE` controls connection reuse (default `60` seconds). Set `POSTGRES_SSLMODE=require` for managed databases that need TLS.

#### Move old SQLite data into PostgreSQL

The old `db.sqlite3` file is no longer used at runtime. To carry the existing records over, export them before switching and load them after PostgreSQL is running:

```bash
# 1. From the old SQLite deployment, export everything except Django's
#    auto-generated permissions and content types.
python manage.py dumpdata \
  --exclude auth.permission \
  --exclude contenttypes \
  --indent 2 > backup.json

# 2. Start PostgreSQL and migrate the new database.
docker compose up -d db
docker compose run --rm web python manage.py migrate

# 3. Load the export, then start the site.
docker compose run --rm -v "$PWD:/backup" web python manage.py loaddata /backup/backup.json
docker compose up -d
```

Keep `backup.json` and `db.sqlite3` until the new database has been verified.

### Plain Docker (no Compose)

Build once, then run with the same `.env` file. `--env-file` passes `DJANGO_SECRET_KEY`, `POSTGRES_*`, and `DJANGO_SUPERUSER_*` into the container; without it the administrator cannot be created and the container stops.

PostgreSQL must be reachable from the container. Either point `POSTGRES_HOST` at a database you already run, or start a container for it:

```bash
docker network create storeapp-net

docker run -d --name storeapp-db \
  --restart unless-stopped \
  --network storeapp-net \
  -e POSTGRES_DB=storeapp \
  -e POSTGRES_USER=storeapp \
  -e POSTGRES_PASSWORD=change-me \
  -v storeapp-pgdata:/var/lib/postgresql/data \
  postgres:16-alpine

docker build -t storeapp .

docker run -d --name storeapp \
  --restart unless-stopped \
  --network storeapp-net \
  -p 0.0.0.0:8000:8000 \
  --env-file .env \
  -e POSTGRES_HOST=storeapp-db \
  -v storeapp-media:/app/media \
  storeapp
```

Then check the log — it should say `PostgreSQL is ready.`, `Administrator created successfully.` (or `Administrator already exists.`):

```bash
docker logs storeapp
```

Uploads live in the named volume `storeapp-media`, so recreating the container keeps them. The volume is created writable by the container user (uid 1000), which avoids host-permission failures. To use a host folder instead, replace the volume with `-v "$PWD/media:/app/media"` and run `sudo chown -R 1000:1000 media` once. See [Data persistence](docs/DATA_PERSISTENCE.md) for backing up uploads.

### Frontend changes

The Docker image does not build the React app; it copies the built files in `formations/static/` and the template in `formations/templates/formations/index.html`. After changing anything under `FrontEnd/formations/`, rebuild and commit the output before building the image:

```bash
cd FrontEnd/formations
npm install
npm run build
```

`npm run build` writes the bundles to `formations/static/formations/` and updates the Django template, so the two always reference the same files.

## Secrets

`.env` is not stored in git. It exists only on the machine or host that runs the site. Copy `.env.example` to `.env` and fill in real values; `DJANGO_SECRET_KEY` and `DJANGO_SUPERUSER_PASSWORD` are required.

For hosting, set the same variables in the host's environment or secret settings instead of uploading `.env`. The image never contains them.

`DJANGO_SUPERUSER_PASSWORD` is used only when the administrator is first created. To change it later, use `/admin/django/auth/user/`, or:

```bash
# Compose
docker compose exec web python manage.py changepassword admin

# Plain Docker
docker exec -it storeapp python manage.py changepassword admin
```

If the account was never created, check the container log for the reason (`docker logs storeapp`) and create it by hand:

```bash
docker exec -it storeapp python manage.py createsuperuser
```
