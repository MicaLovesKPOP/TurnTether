// SPDX-License-Identifier: AGPL-3.0-or-later
import { listen } from "./links.mjs";
const service = await listen(8788, null, process.env.TURNTETHER_RELAY_TOKEN);
console.log("Single-pair relay on 127.0.0.1:8788. Use a private TLS proxy.");
process.once("SIGINT", () => service.close());
process.once("SIGTERM", () => service.close());
