// SPDX-License-Identifier: AGPL-3.0-or-later
import fs from "node:fs";
import path from "node:path";
import {quota,PUBLIC_BUDGET} from "./quota.mjs";
export function hostQuota(dir) {
  const file=path.join(dir,"public-quota.json");
  return quota({limit:PUBLIC_BUDGET.host,reserve:40,
    read(){try{return fs.readFileSync(file,"utf8");}catch(e){if(e.code==="ENOENT")return null;throw e;}},
    write(text){
      fs.writeFileSync(file+".tmp",text,{mode:0o600,flush:true});
      fs.renameSync(file+".tmp",file);
    }
  });
}
