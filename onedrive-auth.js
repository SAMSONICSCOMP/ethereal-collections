import { InteractionRequiredAuthError, PublicClientApplication } from "@azure/msal-browser";

(() => {
  const core = window.EtherealOneDriveBackupCore;
  const graphRoot = "https://graph.microsoft.com/v1.0";
  const scopes = ["Files.ReadWrite.AppFolder"];
  const statusElement = document.querySelector("#onedrive-status");
  const connectButton = document.querySelector("#onedrive-connect-button");
  const disconnectButton = document.querySelector("#onedrive-disconnect-button");
  const appRoot = new URL("./", document.baseURI);
  const redirectUri = new URL("auth-redirect.html", appRoot).href;
  let clientId = "";
  let application = null;
  let initialized = false;
  let account = null;
  let statusMessage = "Checking OneDrive setup...";
  let statusType = "loading";
  let pendingSnapshot = null;
  let backupTimer = null;
  let backupQueue = Promise.resolve();
  let lastBackupTime = 0;

  const renderStatus = (message = statusMessage, type = statusType) => {
    statusMessage = message;
    statusType = type;
    if (statusElement) {
      statusElement.textContent = message;
      statusElement.dataset.status = type;
    }
    if (connectButton) {
      connectButton.disabled = !clientId || !application || !initialized || Boolean(account);
      connectButton.hidden = Boolean(account);
    }
    if (disconnectButton) {
      disconnectButton.hidden = !account;
      disconnectButton.disabled = !account;
    }
  };

  const parseErrorResponse = async (response) => {
    const body = await response.text();
    let detail = body || response.statusText;
    try {
      const parsed = JSON.parse(body);
      detail = parsed.error?.message || detail;
    } catch {
      detail = body || response.statusText;
    }
    throw new Error(`OneDrive request failed (${response.status}): ${detail.slice(0, 500)}`);
  };

  const getAccessToken = async () => {
    if (!application || !account) throw new Error("Connect OneDrive to enable automatic backups.");
    try {
      const response = await application.acquireTokenSilent({ scopes, account });
      return response.accessToken;
    } catch (error) {
      if (error instanceof InteractionRequiredAuthError || error.errorCode === "interaction_required") {
        account = null;
        application.setActiveAccount(null);
        renderStatus("OneDrive sign-in expired. Connect again to resume automatic backups.", "error");
        throw new Error("OneDrive sign-in expired. Connect again to resume automatic backups.");
      }
      throw new Error(`Could not get a OneDrive access token: ${error.message}`);
    }
  };

  const graphRequest = async (url, options = {}) => {
    const accessToken = await getAccessToken();
    const response = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...options.headers
      }
    });
    if (!response.ok) await parseErrorResponse(response);
    return response;
  };

  const listBackups = async () => {
    const files = [];
    let nextUrl = `${graphRoot}/me/drive/special/approot/children?$select=id,name,lastModifiedDateTime&$top=100`;
    while (nextUrl) {
      const response = await graphRequest(nextUrl);
      const page = await response.json();
      files.push(...(Array.isArray(page.value) ? page.value : []));
      nextUrl = page["@odata.nextLink"] || "";
    }
    return files;
  };

  const synchronize = async (localSnapshot) => {
    await ready;
    if (!account) throw new Error("Connect OneDrive to sync records on this device.");
    renderStatus("Syncing records from OneDrive...", "busy");
    const latestBackup = core.getLatestBackup(await listBackups());
    if (!latestBackup) {
      renderStatus("No OneDrive backup found. This device's records will be uploaded.", "connected");
      return { snapshot: localSnapshot, hasBackup: false };
    }
    const response = await graphRequest(`${graphRoot}/me/drive/items/${encodeURIComponent(latestBackup.id)}/content`);
    const backup = await response.json();
    if (!backup || backup.version !== 1 || !Array.isArray(backup.customers) ||
      !Array.isArray(backup.purchases) || !Array.isArray(backup.activities) ||
      (backup.recycleBin !== undefined && !Array.isArray(backup.recycleBin))) {
      throw new Error("The latest OneDrive backup has an invalid format.");
    }
    const snapshot = core.mergeBackupStates(localSnapshot, backup);
    renderStatus("OneDrive records synced.", "saved");
    return { snapshot, hasBackup: true };
  };

  const createBackup = async (snapshot) => {
    if (!account) return;
    const now = Math.max(Date.now(), lastBackupTime + 1);
    lastBackupTime = now;
    const payload = core.createBackupPayload(snapshot, new Date(now).toISOString());
    const filename = core.createBackupName(new Date(now));
    const uploadUrl = `${graphRoot}/me/drive/special/approot:/${filename}:/content`;
    renderStatus("Saving a backup to OneDrive...", "busy");
    const uploadResponse = await graphRequest(uploadUrl, {
      method: "PUT",
      body: JSON.stringify(payload)
    });
    await uploadResponse.arrayBuffer();

    try {
      const oldBackups = core.getBackupsToPrune(await listBackups());
      await Promise.all(oldBackups.map((file) =>
        graphRequest(`${graphRoot}/me/drive/items/${encodeURIComponent(file.id)}`, { method: "DELETE" })
      ));
    } catch (error) {
      throw new Error(`The backup was uploaded, but older backups could not be cleaned up: ${error.message}`);
    }

    renderStatus(`OneDrive backup saved at ${new Date(now).toLocaleTimeString()}.`, "saved");
  };

  const reportBackupError = (error) => {
    const message = error instanceof Error ? error.message : "OneDrive backup failed.";
    console.error("Could not save an automatic OneDrive backup:", error);
    renderStatus(`OneDrive backup failed: ${message}`, "error");
  };

  const schedule = (snapshot) => {
    if (!account) return;
    pendingSnapshot = snapshot;
    window.clearTimeout(backupTimer);
    backupTimer = window.setTimeout(() => {
      const nextSnapshot = pendingSnapshot;
      pendingSnapshot = null;
      const save = () => createBackup(nextSnapshot);
      backupQueue = backupQueue.then(save, save).catch(reportBackupError);
    }, 1200);
  };

  const initialize = async () => {
    if (!core) throw new Error("OneDrive backup support did not load.");
    const configResponse = await fetch(new URL("cloud-config.json", appRoot), { cache: "no-store" });
    if (!configResponse.ok) throw new Error(`Could not load OneDrive configuration (${configResponse.status}).`);
    const config = await configResponse.json();
    clientId = typeof config.microsoftClientId === "string" ? config.microsoftClientId.trim() : "";
    if (!clientId) {
      renderStatus("OneDrive needs a Microsoft app ID. See the OneDrive setup guide.", "setup");
      return;
    }

    application = new PublicClientApplication({
      auth: {
        clientId,
        authority: "https://login.microsoftonline.com/common",
        redirectUri
      },
      cache: { cacheLocation: "localStorage" }
    });
    await application.initialize();
    initialized = true;
    account = application.getActiveAccount() || application.getAllAccounts()[0] || null;
    if (account) application.setActiveAccount(account);
    renderStatus(
      account
        ? "Connected. Backups save to OneDrive after each change."
        : "Connect OneDrive to enable automatic backups.",
      account ? "connected" : "ready"
    );
  };

  const ready = initialize().catch((error) => {
    console.error("Could not initialize OneDrive backups:", error);
    renderStatus(`OneDrive setup failed: ${error.message}`, "error");
  });

  const connect = async (snapshot, autoSyncEnabled = false) => {
    await ready;
    if (!application || !initialized || !clientId) {
      throw new Error("OneDrive is not configured. Follow the OneDrive setup guide.");
    }
    renderStatus("Waiting for Microsoft sign-in...", "busy");
    const response = await application.loginPopup({
      scopes,
      prompt: "select_account",
      redirectUri
    });
    account = response.account;
    application.setActiveAccount(account);
    if (autoSyncEnabled) {
      return synchronize(snapshot);
    }
    if (snapshot.customers.length || snapshot.purchases.length || snapshot.activities.length || snapshot.recycleBin.length) {
      await createBackup(snapshot);
    } else {
      renderStatus("Connected. Automatic backups start when you save records.", "connected");
    }
  };

  const disconnect = async () => {
    if (application && account) await application.clearCache({ account });
    account = null;
    window.clearTimeout(backupTimer);
    pendingSnapshot = null;
    renderStatus("Disconnected. Existing OneDrive backup files were not deleted.", "ready");
  };

  connectButton?.addEventListener("click", async () => {
    connectButton.disabled = true;
    try {
      const snapshot = window.etherealCreateBackupSnapshot();
      const syncResult = await connect(snapshot, document.querySelector("#onedrive-auto-sync-enabled")?.checked);
      if (syncResult) window.etherealApplyOneDriveSync?.(syncResult);
    } catch (error) {
      reportBackupError(error);
    } finally {
      renderStatus();
    }
  });

  disconnectButton?.addEventListener("click", async () => {
    disconnectButton.disabled = true;
    try {
      await disconnect();
    } catch (error) {
      reportBackupError(error);
    } finally {
      renderStatus();
    }
  });

  renderStatus();
  window.etherealOneDriveBackup = { ready, schedule, connect, disconnect, synchronize, isConnected: () => Boolean(account) };
})();
