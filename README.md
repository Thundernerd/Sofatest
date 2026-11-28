# Sofatest

A small page with a light/dark theme toggle in its header (`index.html`, `styles.css`, `theme.js`),
whose theme can sync across a visitor's devices with an anonymous sync code (`sync.js`, `server.js`).
Beside the toggle, visitors can pick a Small, Medium or Large text size (Medium by default). That choice is
remembered on the device it was picked on only and is never synced.
It also has an accent colour picker (`accent.js`), remembered on this device (not synced).

## Run it with sync

```sh
node server.js
```

Then visit http://localhost:8000. The server uses only Node's built-in modules, so there is nothing to install.

- **Turn on sync** gives a code and a link. Enter the code, or open the link, on another device to link it.
  From then on, the latest theme choice on any linked device shows on the others when they load or are focused again.
- **Stop syncing on this device** forgets the code on that device only. It keeps its current theme.
- There are no accounts and no personal data. The server stores only `code → { theme, updatedAt }`.
  The code is the only key, so anyone who has it can read and change that theme. If you lose it, turn on sync again.

Settings:

| Variable         | Default          | Purpose                                                             |
| ---------------- | ---------------- | ------------------------------------------------------------------- |
| `PORT`           | `8000`           | Port to listen on                                                   |
| `HOST`           | `127.0.0.1`      | Address to listen on; use `HOST=0.0.0.0` to try it from other devices on your network |
| `SYNC_DATA_FILE` | `data/sync.json` | Where the sync records are kept (git-ignored)                       |

Run one server process per data file. The server keeps no request logs. If you put a proxy in front of it,
note that sync codes appear in API paths (`/api/sync/<code>`), so keep them out of its logs.

## Run it without sync

Open `index.html` in a browser, or serve the folder with `python3 -m http.server` and visit http://localhost:8000.
The theme toggle works and is remembered on that device, and so is the accent colour picker (not synced). Opened as a file, the sync panel is hidden.
Served by another static server, it shows but can't reach a sync server.

## Tests

Run the tests (no dependencies) with `node --test tests/*.test.js`.
