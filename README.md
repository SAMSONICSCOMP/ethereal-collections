# Ethereal Collections

The static GitHub Pages app stores records in the current browser. Optional OneDrive backup uploads a copy to the signed-in Microsoft account's app-specific OneDrive folder. Turn on **Automatically merge OneDrive records on this device at startup** to merge the latest OneDrive backup into the current browser when the app opens. This works on mobile browsers as well as desktop browsers; connect OneDrive and enable the setting on each device. Records with the same ID use the current browser's version.

## OneDrive setup

OneDrive backup requires a Microsoft Entra app registration. The application ID is public configuration; do not add a client secret to this static site.

1. Register a single-page application that supports organizational and personal Microsoft accounts.
2. Add this exact redirect URI as a **Single-page application**:
   `https://samsonicscomp.github.io/ethereal-collections/auth-redirect.html`
3. Add the Microsoft Graph **delegated** permission `Files.ReadWrite.AppFolder`.
4. Put the app registration's Application (client) ID in `microsoftClientId` in `cloud-config.json`.
5. Commit and push the config change. Then open the site and select **Connect OneDrive**.

Once connected, saved changes are backed up to the app folder in OneDrive. The app keeps the five newest backups. Disconnecting removes the app's cached sign-in from this browser but does not delete files already in OneDrive. Use the existing **Restore backup** control after downloading a backup file from OneDrive.

Backups contain customer and transaction records. Connect only an account where you are authorized to store those records.

## Build and test

Run `npm ci`, `npm run build`, and `npm test`. The build creates the browser authentication bundles in `assets/`; commit those generated files when publishing to GitHub Pages.
