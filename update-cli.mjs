// SPDX-License-Identifier: AGPL-3.0-or-later
process.argv.splice(2,0,"update");
await import("./windows-entry.mjs");
