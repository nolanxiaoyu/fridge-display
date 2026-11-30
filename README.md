# Fridge Display

Know what's in your fridge and what to use first.

This project started with a carton of eggs that had been in the fridge for nearly a month. The goal is to log groceries from a phone and glance at the same inventory on a simple screen by the fridge.

## Run the prototype

With Node.js installed, open a terminal in the project folder and run:

```sh
node serve.mjs
```

Open [Fridge Display on localhost](http://127.0.0.1:4173). Choose **Try sample items** for three sample batches with fictional dates, or add your own batch. **Open display** switches to a read-only view with larger food names. Each batch can have its own quantity, storage location, stored date, and optional package date.

The prototype saves records in browser local storage. To try both views together, open inventory and display in two tabs using the same browser profile and localhost URL. Changes in one tab appear in the other. A shared database will be needed to sync a phone and a separate display.

The countdown tracks the date you enter from the package. Check the label for what that date means and for the required storage conditions.

## Code map

| File | Purpose |
| --- | --- |
| `index.html` | Inventory, entry form, and batch card markup |
| `styles.css` | Layout and styling for the inventory and display views |
| `app.js` | Batch editing, date calculations, display rendering, and browser storage |
| `serve.mjs` | Local server for the three frontend files |

## Next milestones

1. Add a quick way to re-add a frequently purchased food with a fresh storage date.
2. Add a household database and sync between a phone and a separate display.
3. Add reusable food profiles with sourced storage guidance and nutrition information.
4. Experiment with optional AI-assisted entry using provider API credentials kept on the server.
