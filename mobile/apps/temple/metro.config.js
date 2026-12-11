const { getDefaultConfig } = require("expo/metro-config");
// Expo auto-detects npm workspaces; this file exists so a future customisation has a home.
module.exports = getDefaultConfig(__dirname);
