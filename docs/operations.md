# Naya order operations

Use fictional customers and tracking numbers. Run the commands from the shop directory. Local checkout simulates payment. Stripe runs only in its test environment. These commands do not send mail, book shipments or move money.

## Save a recovery copy

**For an existing installation, stop both old services first.** Make a backup before you start the updated shop, seller service, order commands or mail commands. The first connection adds parcel tracking and the order outbox in one transaction. It keeps existing orders and queues no historical events.

Choose new folders on private storage outside the repository. The parent folder must exist. For a fresh shop, start it once to create the database before trying these steps.

~~~sh
npm run database -- backup "$HOME/naya-backup-01"
npm run database -- restore "$HOME/naya-backup-01" "$HOME/naya-check-01"
~~~

The backup command uses SQLite to copy a consistent view of `~/.naya-test/shop.sqlite`. It includes committed changes in the write-ahead log. After the upgrade you can make routine backups while the shop runs. Each backup contains the database and its SHA-256 checksum. The restore command checks the copied bytes, required tables, integrity and foreign keys before publishing the new database. Both commands refuse to overwrite a folder.

The database includes addresses, order access keys, inventory and outbox state. Keep backups encrypted on private storage. The checksum detects damage. Only restore trusted copies. The database excludes browser data, service credentials and local email previews. Preserve the private preview folder separately if you need it.

## Recover the shop

1. Stop the shop, seller service and mail jobs. Keep the existing folder intact. Move `~/.naya-test` to a new private location if it exists. Move the entire folder so old SQLite journals stay with their original database.
2. Run the restore command with `"$HOME/.naya-test"` as the new destination.
3. Before starting the shop, run `npm run orders -- stock` and `npm run orders -- list`. Check expected order references, quantities and statuses. Check pending mail with `npm run mail -- status`. Changes after the backup need separate review.
4. Restart the services after verification. If a check fails, keep both folders and switch back to the original folder with the services stopped.

## Manage shipments and refunds

Use the seller page or the commands below. Replace the sample reference with a local simulated order. Choose only the actions you want to test.

~~~sh
npm run orders -- preparing NY-0123456789AB
npm run orders -- sent NY-0123456789AB laposte AA0012345FR
npm run orders -- refunded NY-0123456789AB
~~~

Tracking is optional. Supply a carrier and a number together. The accepted carriers are `laposte`, `chronopost` and `mondialrelay`. Use 6 to 35 ASCII letters or digits. A shipment keeps its tracking details if you later mark a simulated refund.

| Local order state | Action | Stock change |
| --- | --- | --- |
| Simulated | Cancel | Returns the reserved items |
| Preparing | Refund | Returns the reserved items |
| Sent | Refund | Leaves stock unchanged |

Refunds are final and apply only to local simulations. No Stripe refund is initiated.

## Preview buyer messages

~~~sh
npm run mail -- status
npm run mail -- preview
~~~

The shop queues a receipt on local confirmation or verified sandbox payment. It queues later shipment, cancellation and simulated refund events in the same transaction as the order change. An unpaid reservation can generate a cancellation without a receipt.

The preview command processes up to 100 due messages. It writes plain-text `.eml` files in `~/.naya-test/mail/`. The files use a reserved test recipient. They omit the buyer’s contact details, address and order access key. They can contain the order reference, prices and parcel number. Keep the folder private.

The command prints counts. A completed preview means a local file exists at the time of processing. No service sends it. Repeat the command to process further batches. A failure delays the next attempt by five seconds, doubling to at most one hour. An interrupted worker releases its claim after one minute. Later messages for that order wait. Other orders can proceed.

Repeated attempts use the same event key and file name. A matching existing file counts as complete. A different file blocks the event. Inspect it privately and move it aside before retrying. Keep old previews separate from a restored shop.

## Verify the workflow

Run `node --test test/operations.test.mjs` with Node.js 22.13 or later. The tests use temporary homes and synthetic orders. They exercise rollback, concurrent workers, retries, email formatting, refunds and recovery from both the original and updated SQLite schemas.
