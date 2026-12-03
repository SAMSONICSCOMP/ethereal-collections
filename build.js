"use strict";

const esbuild = require("esbuild");
const fs = require("node:fs/promises");

const bundleOptions = {
  bundle: true,
  minify: true,
  platform: "browser",
  target: ["es2022"],
  legalComments: "eof"
};

const build = async () => {
  await Promise.all([
    esbuild.build({
      ...bundleOptions,
      entryPoints: ["onedrive-auth.js"],
      outfile: "assets/onedrive-auth.bundle.js",
      format: "iife"
    }),
    esbuild.build({
      ...bundleOptions,
      entryPoints: ["onedrive-redirect.js"],
      outfile: "assets/onedrive-redirect.bundle.js",
      format: "iife"
    })
  ]);
  await fs.copyFile("node_modules/@azure/msal-browser/LICENSE", "assets/MSAL-LICENSE.txt");
  await fs.copyFile("node_modules/@azure/msal-common/LICENSE", "assets/MSAL-COMMON-LICENSE.txt");
};

build().catch((error) => {
  console.error("Could not build the OneDrive authentication scripts:", error);
  process.exitCode = 1;
});
