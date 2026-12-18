# StitchClock

StitchClock is a browser-based craft timer for organizing projects and tracking crafting sessions.

## Project structure

- `index.html` contains the page markup.
- `assets/css/app.css` contains application-specific styling.
- `assets/js/app.js` contains application behavior and local state management.
- `assets/js/tailwind.config.js` contains the Tailwind theme configuration.

## Run locally

Open `index.html` directly, or serve the project directory with a local static server:

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000`. Tailwind CSS and web fonts are loaded from CDNs, so those resources require an internet connection.

## Project data

Projects and settings are stored in the browser's local storage. Storage is isolated by browser origin, so export a JSON backup before switching between opening `index.html` directly and using a local server. Import that backup after switching.
