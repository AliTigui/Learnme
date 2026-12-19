# Store — Django

Electronics catalogue, customers, wishlist/cart, order requests, sales, payments,
deliveries, product pricing and PDF invoices/proforma quotations.
Client: [`FrontEnd/store`](../FrontEnd/store/README.md).

## Routes and roles

- `/store/`: public catalogue; signed-in customers also access their account,
  cart, favourites and orders.
- `/store/?workspace=1`: explicit staff workspace.
- `/store/?account=1`: customer order table; switch to quotations with the tabs,
  or open `/store/?account=1&documents=quotations` directly.
- `/account/`: unified customer profile, including orders/invoices and wishlists.
- `/store/invoices/<signed-token>/` and `/store/quotations/<signed-token>/`:
  online documents; append `download/` for PDFs with matching QR links.
- `/store/api/`: catalogue, customer and staff resources; see `urls.py` for router
  actions and document routes.

Visitors browse products; customers submit order requests and see only their own
records. Staff manage sales, delivery status, cash payments, customers, quotations
and prices. Payments are arranged offline. Sales deduct stock; returned items
restore it using the backend's transaction logic.

Product inventory is owned by `stock`. Use the workspace's Stock link to create
products, blocks and subblocks. Formation product requirements are shared with
`formations`; manage categories, teachers, seasons and class hours there.
New customer accounts and quotations can be created directly in the store workspace.

Quotation validity is computed from saved catalogue prices (`unit_price`) versus
current selling prices. Any difference invalidates it; restoring all prices
restores validity. Approved discounts (`final_unit_price`) remain valid.
Legacy workflow/expiry fields remain internally but do not determine the displayed
Valid/Invalid status. Conversion rejects invalid or already-converted quotations.

Use `demo_customer_1` to compare Valid/Invalid quotations and all delivery states;
`demo_student_1` has a valid discounted quotation and pickup orders. Follow the
`DEMO-PRICE-CHECK` exercise in [Demo data](../docs/DEMO_DATA.md).

## Development

Use the root [setup guide](../README.md). From the repository root:

```sh
python manage.py migrate
python manage.py check
python manage.py test store stock
python manage.py runserver_lan
```

Build the paired Vite app for templates/static assets. Configure database/media
storage through the project settings; no separate database is needed per app.
