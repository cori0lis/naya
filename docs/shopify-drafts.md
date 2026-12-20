# Prepare four Shopify drafts

Run these commands from the Naya project with Node.js 22.13 or later. The script reads only the [local catalogue](../assets/js/catalog.mjs). It needs no Shopify credentials. It writes one new file and refuses to replace an existing file.

```sh
node --test test/shopify-drafts.test.mjs
node tools/shopify-drafts.mjs "$HOME/naya-drafts.csv"
```

Open the file in a text editor. Expect four French product names and descriptions. The catalogue IDs become URL handles. The vendor is Naya. Each product has a Chat or Chien tag. The last two values on each row must be `false,draft`. Keep the UTF-8 encoding, comma separators and LF line endings.

**Keep the products in draft.** The CSV omits sample prices and stock. Shopify defaults missing prices to 0.00. Stock tracking can be off. The file also omits SKUs, weights, images and variant details. It creates simple products. See [Shopify’s CSV fields and defaults](https://help.shopify.com/en/manual/products/import-export/using-csv).

## Review before any import

1. Test in a development store first. Check that you have a current product backup. Compare the four handles with existing products. Stop if a handle already exists. This file is for new products only.
2. In **Products**, choose **Import** and add the CSV. Leave matching product overwrite off. Clear the option to publish to all channels. Review the preview before confirming anything. Stop if it shows unexpected changes.
3. Only proceed with authorization. Shopify cannot cancel a running import. Afterward, verify all four products are drafts and unavailable on every sales channel. See [Shopify’s import instructions](https://help.shopify.com/en/manual/products/import-export/import-products).
4. Keep each product unpublished until you verify its price and currency, inventory tracking, stock by location, shipping weight, taxes, fulfilment and label details. Add approved photos and alt text directly to the draft. Local image paths cannot be imported.

The CSV does not connect checkout or synchronize future catalogue changes. It contains no customer or order records.
