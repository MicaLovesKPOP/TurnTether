// SPDX-License-Identifier: AGPL-3.0-or-later
import fs from "node:fs/promises";
import path from "node:path";
import {windowsHost} from "./windows-update.mjs";
const dir=path.resolve("turntether-private");
let key;
try{key=await fs.readFile(path.join(dir,"release-public.pem"),"utf8");}
catch(e){if(e.code!=="ENOENT")throw e;}
const selected=await windowsHost(dir,key).active();
await import(selected.entry.href);
