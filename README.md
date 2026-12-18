# StitchClock

StitchClock is a browser-based craft timer for organizing projects and tracking crafting sessions.

## Project structure

- `index.html` contains the page markup.
- `assets/css/app.css` contains application-specific styling.
- `assets/js/app.js` contains application behavior and local state management.
- `assets/js/tailwind.config.js` contains the Tailwind theme configuration.

## Summary

The Summary tab reports tracked time and project activity for this year, the last 30 or 90 days, or an inclusive custom date range. Time is attributed to the dates when each session took place; currently running sessions are included and refresh periodically. Charts group activity by day, week, month, or year depending on the selected range.

## Run locally

Open `index.html` directly, or serve the project directory with a local static server:

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000`. Tailwind CSS and web fonts are loaded from CDNs, so those resources require an internet connection.

## Project data

Projects and settings are stored in the browser's local storage. Storage is isolated by browser origin, so export a JSON backup before switching between opening `index.html` directly and using a local server. Import that backup after switching.
