"use strict";

(() => {
  const BACKUP_PREFIX = "EtherealCollections-";
  const BACKUP_PATTERN = /^EtherealCollections-\d{8}T\d{9}Z\.json$/;
  const MAX_BACKUPS = 5;

  const createBackupPayload = (state, exportedAt = new Date().toISOString()) => ({
    version: 1,
    exportedAt,
    customers: state.customers,
    purchases: state.purchases,
    activities: state.activities,
    recycleBin: state.recycleBin
  });

  const createBackupName = (date = new Date()) =>
    `${BACKUP_PREFIX}${date.toISOString().replace(/[-:.]/g, "")}.json`;

  const getBackupsToPrune = (files, keep = MAX_BACKUPS) => {
    const backups = files
      .filter((file) => BACKUP_PATTERN.test(file.name || "") && typeof file.id === "string")
      .sort((first, second) => first.name.localeCompare(second.name));
    return backups.slice(0, Math.max(0, backups.length - keep));
  };

  const api = { createBackupPayload, createBackupName, getBackupsToPrune, MAX_BACKUPS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.EtherealOneDriveBackupCore = api;
})();
