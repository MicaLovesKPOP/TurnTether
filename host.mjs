// SPDX-License-Identifier: AGPL-3.0-or-later
import fs from "node:fs/promises";
import path from "node:path";
import {windowsHost} from "./windows-update.mjs";
const dir=path.resolve("turntether-private");
let key;
try{key=await fs.readFile(path.join(dir,"release-public.pem"),"utf8");}
catch(e){if(e.code!=="ENOENT")throw e;}
const selected=await windowsHost(dir,key).active();
if(selected.root&&path.resolve(process.execPath)!==path.join(selected.root,"node.exe")){
  process.argv.splice(2,0,"host");
  await import("./windows-entry.mjs");
}else await import(selected.entry.href);
