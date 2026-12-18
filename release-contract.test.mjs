// SPDX-License-Identifier: AGPL-3.0-or-later
import {test} from "node:test";
import assert from "node:assert/strict";
import {planUpdate,validateManifest} from "./release-contract.mjs";
const artifact=(version,build,protocols)=>({version,build,protocols,sha256:"a".repeat(64),bytes:42,tag:"v"+version,asset:"test.zip",sourceCommit:"b".repeat(40)});
const old={android:artifact("0.6.3",11,[1]),windows:artifact("0.6.3",1,[1]),relay:artifact("0.6.3",1,[1])};
const manifest=(components,channel="preview")=>({schema:1,productVersion:"0.7.0",releaseSequence:12,channel,components});
const opts={channel:"preview",lastReleaseSequence:11};
test("skip unchanged components and an uninstalled relay",()=>{
  const target={...old,windows:artifact("0.7.0",2,[1]),relay:artifact("0.7.0",2,[1])};
  assert.deepEqual(planUpdate({android:old.android,windows:old.windows},manifest(target),opts).order,["windows"]);
});
test("tandem update preserves common compatibility at every step",()=>{
  const target={...old,android:artifact("0.7.0",12,[2]),windows:artifact("0.7.0",2,[1,2]),relay:artifact("0.7.0",2,[1,2])};
  assert.deepEqual(planUpdate(old,manifest(target),opts).order,["relay","windows","android"]);
});
test("breaking lockstep release needs compatibility bridge",()=>{
  const target={android:artifact("0.7.0",12,[2]),windows:artifact("0.7.0",2,[2]),relay:artifact("0.7.0",2,[2])};
  assert.equal(planUpdate(old,manifest(target),opts).status,"bridge-required");
});
test("stable excludes preview, old manifest and downgraded components fail",()=>{
  assert.throws(()=>planUpdate(old,manifest(old)));
  assert.throws(()=>planUpdate(old,manifest(old),{...opts,lastReleaseSequence:13}));
  assert.throws(()=>planUpdate(old,manifest({...old,windows:artifact("0.6.2",2,[1])}),opts));
});
test("invalid hashes, target protocol mismatch and reused build rejected",()=>{
  assert.throws(()=>validateManifest(manifest({...old,android:{...old.android,sha256:"bad"}})));
  assert.throws(()=>validateManifest(manifest({...old,android:artifact("0.7.0",12,[2])})));
  assert.throws(()=>planUpdate(old,manifest({...old,windows:artifact("0.7.0",1,[1])}),opts));
});
