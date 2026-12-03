"use strict";

(() => {
  const createBackupPayload = (state, exportedAt = new Date().toISOString()) => ({
    version: 1,
    exportedAt,
    customers: state.customers,
    purchases: state.purchases,
    activities: state.activities,
    recycleBin: state.recycleBin
  });

  const api = { createBackupPayload };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.EtherealOneDriveBackupCore = api;
})();
