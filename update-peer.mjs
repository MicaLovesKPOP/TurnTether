// SPDX-License-Identifier: AGPL-3.0-or-later
import fs from "node:fs";
import path from "node:path";
import {createHash,randomUUID} from "node:crypto";
export const binding=dir=>createHash("sha256").update(fs.readFileSync(path.join(dir,"pair.key"))).digest("hex");
export function peerUpdates(dir){
  const inventory=path.join(dir,"phone-build.json"),offer=path.join(dir,"android-offer.json");
  return phone=>{
    if(!phone||phone.packageName!=="dev.turntether.phone"||!Number.isSafeInteger(phone.build)||phone.build<1||
      typeof phone.version!=="string"||!/^\d+\.\d+\.\d+$/.test(phone.version)||phone.version.length>40)return;
    const pair=binding(dir);
    const tmp=inventory+"."+randomUUID();
    fs.writeFileSync(tmp,JSON.stringify({pair,at:Date.now(),android:{version:phone.version,build:phone.build,protocols:[1]}}),{flag:"wx",mode:0o600});
    fs.renameSync(tmp,inventory);
    if(!fs.existsSync(offer))return;
    const o=JSON.parse(fs.readFileSync(offer,"utf8"));
    if(o.pair===pair&&o.from===phone.build&&o.until>Date.now()&&o.target.build>phone.build)return o.target;
  };
}
