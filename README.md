# Naya

A static “Coming soon” page with a photograph and two newsletter signup layouts.
The repository includes the compiled Tailwind stylesheet. You can preview the page without installing Node.js.

## Preview without submitting data

**The French form posts to an external SheetMonkey endpoint.** Leave the form unsubmitted during a local preview.

Run this command from the repository root with Python 3.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [the local page](http://127.0.0.1:8000/).
Check that the banner loads and the newsletter section has styles.
Use Tab to reach both email fields. Resize the window to compare the two layouts.

## Edit the design

Use Node.js 22 and npm to rebuild the stylesheet from the repository root.

```sh
npm ci
npm run build
```

Edit [src/styles.css](src/styles.css) for the source styles.
[Tailwind](tailwind.config.js) scans [index.html](index.html) and [assets/js](assets/js/).
The build writes the result to [assets/css/main.css](assets/css/main.css).
Run `npm run dev` in a second terminal to watch for changes. The watcher only rebuilds CSS.

## Before collecting addresses

- The French form sends the email and a timestamp instruction to [SheetMonkey](https://dashboard.sheetmonkey.io/). Verify the destination before use.
- The English form points to `#`. Its email field has no name. It cannot register a subscriber.
- The privacy link also points to `#`. Add a notice that explains how you use the address.

Choose one signup flow. Test it with a controlled destination and synthetic data before publishing.
The original project notes mention [Netlify](https://app.netlify.com/) for previews and [HTML form to Google Sheet](https://github.com/levinunnink/html-form-to-google-sheet) as a reference.
