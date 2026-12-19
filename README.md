# Naya

A French newsletter signup page with a responsive photograph and one email field.
The repository includes the compiled Tailwind stylesheet. You can preview the page without installing Node.js.

## Preview without submitting data

**The form posts to an external Sheet Monkey endpoint.** Leave it unsubmitted during a local preview.

Run this command from the repository root with Python 3.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [the local page](http://127.0.0.1:8000/).
At a narrow width, check the photograph, visible email label and privacy link.
With external requests blocked, leave the email field blank or type an invalid address.
The error stays on screen and focus returns to the field. Editing the address clears the message.
The page selects a responsive AVIF or WebP image for the available width. The original JPEG remains available as a fallback.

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

1. Confirm the form action in [index.html](index.html) belongs to the intended [Sheet Monkey](https://sheetmonkey.io/integrations/how-to-submit-javascript-forms-to-google-sheets) account. Check who can access the destination Google Sheet.
2. Review the privacy notice. Confirm the newsletter reply address accepts unsubscribe and deletion requests. Update the notice if the process changes.
3. Intercept the form request with a mock and use a synthetic address. Check that the request includes one `Email` field and one `Created` timestamp instruction.
4. Delay the response and try to submit twice. Expect a single request. Simulate an error and retry. The [signup script](assets/js/newsletter.js) retains the address until a successful response.

The browser can read local files such as [robots.txt](robots.txt) from the same origin.
The policy limits external requests and form submissions to the configured Sheet Monkey URL. If the submission URL changes, update the form action, `form-action` and `connect-src` in [index.html](index.html).
