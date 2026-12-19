read this 
https://github.com/levinunnink/html-form-to-google-sheet
to test before deploy
https://app.netlify.com/
this site uses
https://dashboard.sheetmonkey.io/

## Build the stylesheet

Run `npm ci` and `npm run build` from the project directory.
Tailwind scans `index.html` and `assets/js` and writes the prefixed stylesheet to
`assets/css/main.css`. Edit `src/styles.css` to change the source styles.
Use `npm run dev` to rebuild while you edit.
