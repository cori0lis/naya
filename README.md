# Naya France

A French shop for freeze-dried cat and dog treats. The default checkout runs on your Mac. Use fictional details. It creates a test order and updates local inventory. It sends no email, charges no card and books no shipment.

## Try a purchase

Use Node.js 22.13 or later with npm. Run these commands in the repository.

```sh
npm ci
npm start
```

1. Open [Naya on this Mac](http://127.0.0.1:4173/). Use this exact host. The server renders product pages and handles orders.
2. Choose a cat or dog product. Add a box to the cart. Change the quantity and check the delivery charge.
3. Choose **Remplir avec une adresse de test**. Review the total and confirm the simulation.
4. Use **Imprimer le récapitulatif** to save a PDF without the shipping address. Save the reference. Open **Mes commandes** in the same browser to see the status after a seller update.

Use **Commander à nouveau** on a completed test order to review a combined cart. Confirm to add those items. A separate checkout is still required. If the stock changes or a second tab edits the cart, check the new summary first.

## Try checkout on your phone

On a trusted home Wi-Fi network, run `npm run preview:phone -- YOUR_PRIVATE_IPV4` with the Mac’s Wi-Fi address. Open the printed single-use link on the phone. Keep the link private. The preview uses plain HTTP on the local network. It stops after 30 minutes or when you press Control-C.

The preview uses a fixed fictional address, simulated payments and a separate in-memory database. It cannot reach the seller controls. Closing the tab ends access to the cart and order history in that tab. Stopping the server discards all preview orders. Restart it for a fresh invitation.

## Manage orders and stock

Start the seller service in a second terminal.

```sh
npm run manage
```

Open the private link that appears in that terminal. It contains a temporary access key. Keep it private. Both services use the same local database. Use the seller view to inspect an address, update available stock, mark an order as in preparation and then mark it as sent. These actions only change the test records. You can cancel a simulated order before preparation to return the items to stock.

Filter the list by status or paste the order reference with or without `NY-`. Pages show up to 25 orders each. New orders appear when you refresh or change the search. Open a row to fetch the address and complete order.

At dispatch, choose a carrier and enter a test tracking number of 6 to 35 letters or digits. Leave both fields empty to ship without tracking. The buyer can read the carrier and number in **Mes commandes**. Use **Simuler un remboursement** for local orders. Confirm once more to apply it. Prepared boxes return to stock. Shipped boxes stay out of stock until you record a return manually. Stripe orders have no local refund button.

Run `npm run mail -- status` to check the queue. Use `npm run mail -- preview` to save local message previews. See [order operations](docs/operations.md) for private backups and recovery.

The seller printout includes the delivery address. Keep it private. Refresh if someone else changed the stock. Lock the page when you leave. Stop the service with Control-C to invalidate the link. A restart generates another key. Only the seller service enables the management API.

For terminal access, use `npm run orders -- list` or `npm run orders -- stock`. See [the order commands](server/orders.mjs) for other actions.

Checkout requires browser storage so you can recover the order after a connection loss. The browser stores the cart, checkout attempt and tracking keys for recent orders. The control in **Où vont mes données ?** clears these on this device. Orders and test addresses persist separately in `~/.naya-test/shop.sqlite`. Use `npm run database -- backup /path/to/new-directory` to save a private snapshot outside the repository. Keep the backup private.

## Test catalogue

| Product | For | Weight shown | Sample unit price |
| --- | --- | --- | --- |
| Filet de poulet | Cat | Unconfirmed | €6.90 |
| Filet de dinde | Dog | 28 g | €7.90 |
| Foie de poulet | Cat | 28 g | €5.90 |
| Gésiers de dinde | Dog | 28 g | €6.50 |

The four recipes match the photographed range. The liver and gizzard pages link to the back labels. The turkey fillet weight comes from the outer carton. Confirm the current packaging before release.

Edit [the catalogue](assets/js/catalog.mjs) to set prices and shipping in euro cents. The example uses metropolitan France, €4.90 shipping and free delivery from €39. The postcode check validates the format only. Each new database starts with 40 boxes of each recipe. A cart can contain up to 20 of each. The server recalculates the total and reserves all items in one transaction.

## Explain the design

**Two shoppers each order one box of A and one of B. There are 40 boxes of A and one of B.**
Both checkouts start together and reserve A first. How many boxes of A should remain?
What would happen if the shop saved each line separately?

<details>
<summary>Check your reasoning</summary>

Expect 39 boxes of A and no B. In [`reserve()`](server/store.mjs), `atomic()` starts a SQLite transaction before updating stock.
Only one checkout can take the last B. The other gets HTTP 409 and rolls back its change to A.
Committing each line separately would leave only 38 boxes of A for a single successful order.

Run `node --test --test-name-pattern="two buyers" test/store.test.mjs`.
The [test](test/store.test.mjs) also cancels the winning order and checks that both stock counts return to their starting values.

</details>

## Optional Stripe sandbox

The default simulation needs no credentials. For a separate sandbox test, set `NAYA_PAYMENT=stripe-test`, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in the server environment. Use a test key and the signing secret from the matching listener. Keep them out of source control. The server rejects live keys.

Forward `checkout.session.completed` and `checkout.session.expired` from the sandbox to `http://127.0.0.1:4173/api/stripe`. Restart the storefront with `npm start`. Use synthetic details. Stripe receives the checkout email and order lines in this mode. See [Stripe webhook testing](https://docs.stripe.com/webhooks#test-webhook) and [Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment).

A browser return alone cannot mark an order paid. The server checks signed events or retrieves the linked session. An uncertain request can resume from order tracking. An unlinked pending reservation expires after an hour. A linked reservation needs confirmed session expiry before stock returns. The test suite uses simulated provider responses and local signatures.

## Seller benchmark

Run `node test/list-benchmark.mjs` to compare serialization of the complete 10,000-order synthetic list and the first page of 25 summaries. The test verifies that the first 25 orders match. It reports local SQLite and JSON time only.

## Newsletter and tests

[The newsletter preview](http://127.0.0.1:4173/lettre.html) simulates signup locally. It stays isolated from checkout. For a separate static export, verify the Sheet Monkey account, access rights and privacy text first. Set `NAYA_LETTER_URL` for that export only. Run `node server/export-letter.mjs /path/to/new-directory`. The exported form can send data.

```sh
npm run build
npm test
npx playwright install chromium webkit
npm run test:browser
```

The build compiles [the newsletter CSS](src/styles.css). Edit [shop.css](assets/css/shop.css) and [manage.css](assets/css/manage.css) directly. Browser checks use temporary databases. They cover checkout, recovery, seller actions, accessibility and newsletter behavior.

## Before selling

Keep the persistent shop on loopback. Confirm current ingredients, weights, images, stock, prices, delivery terms, tax handling, seller details, returns and privacy information. Replace the local seller key with authenticated staff accounts for a hosted deployment. Plan data retention and test restoration. Add production payment configuration, receipts, refunds, shipping and monitoring. Verify a complete sandbox purchase and cancellation with the provider before enabling real payments.
