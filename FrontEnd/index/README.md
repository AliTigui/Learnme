# Learn Me Home and Account Profile — React + Vite

The public Learn Me home page connects visitors to the electronics store, formations, courses, articles, and the internal staff workspaces. Each section links to the Django app's existing URL.

`/account/` renders `Profile.tsx`: overview, learning/progress, applications,
interested courses, orders and wishlists. Data comes from `/api/account/profile/`.
Course certificates and invoices have online and PDF links. Section selection
persists in `?section=…`, browser Back is supported, and returning focus refreshes
the data. Guest sign-in returns to the profile; store-only users see empty learning.
Use the accounts in [Demo data](../../docs/DEMO_DATA.md) for manual checks.

## Requirements

- Node.js 22 or newer
- The existing Django project running at `http://127.0.0.1:8000`

## Development

```bash
npm ci
npm run dev
```

Open `http://127.0.0.1:5173`. Vite proxies app and API routes to the existing Django server on port `8000`.

## Production build

```bash
npm run build
```

The build writes static assets to `index/static/index/` and moves the HTML entry point to `index/templates/index/index.html`, which is rendered by the existing `index.views.index` view. Run the command from this app directory so the relative output paths resolve correctly.

The build also bundles `../shared/server-language.ts` to `index/static/index/language.js`
for the Django hub/admin language selectors. Run `collectstatic` for deployment.
Development uses `/static/index/` on the Vite origin.

## Shared product integration

The site header/footer and account discovery come from `../shared`. Staff workspace
links are account-aware. EN/FR/AR selection persists across apps in
`learnme:language`, with `django_language` carrying the choice into Django admin.
UI strings use shared dictionaries; authored product/article/formation text keeps
its original content.

Checks: `npm run lint`, `npm run build`; backend: `python manage.py test index`
from the repository root. See [`index/README.md`](../../index/README.md).
