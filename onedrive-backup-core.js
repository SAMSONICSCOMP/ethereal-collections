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

  const getLatestBackup = (files) => files
    .filter((file) => BACKUP_PATTERN.test(file.name || "") && typeof file.id === "string")
    .sort((first, second) => second.name.localeCompare(first.name))[0] || null;

  const mergeRecords = (remoteRecords, localRecords) => {
    const recordsById = new Map();
    [...remoteRecords, ...localRecords].forEach((record) => {
      if (!record || typeof record.id !== "string") {
        throw new Error("Cannot sync records without a valid ID.");
      }
      recordsById.set(record.id, record);
    });
    return [...recordsById.values()];
  };

  const mergeBackupStates = (localState, remoteState) => {
    const collections = ["customers", "purchases", "activities", "recycleBin"];
    if (!localState || !remoteState || collections.some((key) =>
      !Array.isArray(localState[key]) || !Array.isArray(remoteState[key] || [])
    )) {
      throw new Error("The OneDrive backup has an invalid format.");
    }

    return Object.fromEntries(collections.map((key) => [
      key,
      mergeRecords(remoteState[key] || [], localState[key])
    ]));
  };

  const api = { createBackupPayload, createBackupName, getBackupsToPrune, getLatestBackup, mergeBackupStates, MAX_BACKUPS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else window.EtherealOneDriveBackupCore = api;
})();
