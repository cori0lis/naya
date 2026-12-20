# Preview Naya on Shopify

The local shop works without Shopify. This optional theme uses four Naya recipes and their photos. The ZIP contains no local orders, inventory, customer accounts or subscribers. Shopify handles its own checkout and orders. There is no data sync between the shops.

## Build a new copy

Use Node.js 22.13 or later with zip and unzip. Run these commands in the repository root. Choose new filenames each time.

```sh
node --test test/shopify-*.test.mjs
node tools/shopify-theme.mjs "$HOME/naya-shopify.zip"
node tools/shopify-drafts.mjs "$HOME/naya-drafts.csv"
```

Local tests check the files and the archive. They cannot verify the output of the Shopify Liquid runtime or a hosted payment.

## Check the theme in an isolated development store

1. Save a copy of the current theme and export the product list. Use a private test store that supports custom themes. Keep the existing theme published.
2. Follow [Shopify’s upload guide](https://help.shopify.com/en/manual/online-store/themes/adding-themes). Under **Online Store → Themes → Draft themes**, choose **Import theme → Upload zip file**. Select the theme ZIP. Open its preview. Leave **Boutique Naya → Afficher les boutons d’achat** off.
3. Review the [draft product instructions](shopify-drafts.md) before any import. Use one default variant per recipe. Set the vendor to exactly `Naya`. The home page looks up the four [product handles](https://shopify.dev/docs/api/liquid/objects/all_products) directly. Each vendor and handle match selects the correct photos and recipe details. Check the French text against the current packaging.

| Handle | Recipe |
| --- | --- |
| filet-de-poulet | Filet de poulet |
| foie-de-poulet | Foie de poulet |
| filet-de-dinde | Filet de poitrine de dinde |
| gesiers-de-dinde | Gésiers de dinde |

The switch hides the add, update, remove and checkout controls. A closed preview shows quantities as text. It does not change Shopify permissions or stop purchases through another channel. Keep real products in draft and off all sales channels until launch approval. Draft products may leave the preview empty. To check a populated theme, use separate test products on the private development store. This theme shows only the four Naya recipes on the home page. Keep the existing theme on a shop that sells other brands.

4. In the test store, set sample prices above zero and enable stock tracking. Verify the empty cart, an unavailable recipe, a zero price, a product with options and an unrelated handle. Check a different vendor with the same handle. Confirm that these cases cannot start checkout through the theme.

   Set a [tracked variant](https://shopify.dev/docs/api/liquid/objects/variant) to deny sales beyond stock. Test with one box left. The product page subtracts [all boxes of that variant in the cart](https://shopify.dev/docs/api/liquid/filters/item_count_for_variant). At zero remaining it links to the cart. Reduce stock after adding boxes. Check that the cart blocks checkout until you reduce the total. The limits reflect the last page load. Shopify must validate changes and final availability at checkout.
5. Turn on the buttons in the isolated preview. Add two different recipes. Change a quantity. Remove one line. Reload the page. Verify the cart total, delivery and payment with [a Shopify test order](https://help.shopify.com/en/manual/checkout-settings/test-orders). Check the order and stock change in the admin. Keep real cards and customer data out of this test.
6. On iPhone, use VoiceOver to select a recipe, change quantities and return to the catalogue. On desktop, use Tab and Enter to reach the main content. Check each label, focus position and total. Close the preview and switch the buttons off after testing.

## Before launch

Confirm permission for each photo. Verify product weights, prices, currency, tax settings, stock by location, shipping rates, seller details, contact address and return policy. Review the checkout, payment provider, customer messages and fulfilment process. Check the store language and policy pages. Plan how to restore the previous theme and sales channel settings. Obtain approval before publication or live payments.
