# LubeLogger, static version

A browser-only adaptation of [LubeLogger](https://github.com/hargata/lubelog) that runs on GitHub Pages. No server, .NET or database.

## Put it online

1. Create a GitHub repository (it must be public on a free GitHub plan).
2. **Add file > Upload files**, drag in everything from this folder, including `lib` and `img`, and commit. `index.html` must be at the top level.
3. **Settings > Pages > Deploy from a branch**, pick `main` and `/ (root)`, and save.
4. After a minute or two it is live at `https://<username>.github.io/<repository>/`.

## Your data

Records, photos and attachments are stored in the browser (IndexedDB) on the device you use. They are never uploaded to GitHub, and anyone else who opens the page sees their own empty garage. Devices do not sync, and clearing site data erases everything, so download backups from **Settings**.

## Moving from the Windows or Docker version

In the original, use **Export to CSV** on each tab. Here, add the vehicle, open the same tab and choose **Import via CSV** from the arrow beside the Add button. Notes, reminders, inspections, photos and attachments have no CSV export and must be re-entered.

## Not included

Logins and sharing, email notifications, the API and webhooks, kiosk mode, translations, supply requisition, odometer adjustment, vehicle maps, stickers, and custom fields (imported custom fields are added to the record's notes).

## Files

`app.js` screens, `calc.js` fuel, reminder and CSV rules, `db.js` storage, `sw.js` offline use. No build step.

MIT License. Original work copyright Hargata Softworks; see `LICENSE`.
