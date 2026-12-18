#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_HOME:?Android SDK is required}"
tools="$sdk/build-tools/36.0.0"
api="$sdk/platforms/android-36/android.jar"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/classes" "$tmp/assets" "$tmp/dex"
cp LICENSE index.html routes.mjs wire.mjs phone.mjs quota.mjs sync.mjs "$tmp/assets/"
javac -encoding UTF-8 -source 11 -target 11 -classpath "$api" -d "$tmp/classes" Main.java
jar cf "$tmp/main.jar" -C "$tmp/classes" .
java -cp "$tools/lib/d8.jar" com.android.tools.r8.D8 --min-api 29 --lib "$api" --output "$tmp/dex" "$tmp/main.jar"
for mode in regular pilot regular-next pilot-next; do
  code=12 version=0.7.0-preview package=dev.turntether.phone
  cp AndroidManifest.xml "$tmp/AndroidManifest.xml"
  if [[ "$mode" == *-next ]]; then
    code=13 version=0.7.1-preview
    sed -i 's/android:versionCode="12" android:versionName="0\.7\.0-preview"/android:versionCode="13" android:versionName="0.7.1-preview"/' "$tmp/AndroidManifest.xml"
  fi
  if [[ "$mode" == pilot* ]]; then
    package=dev.turntether.pilot
    sed -i 's/package="dev.turntether.phone"/package="dev.turntether.pilot"/;s/android:name=".Main"/android:name="dev.turntether.phone.Main"/;s/android:label="TurnTether"/android:label="TurnTether Pilot"/' "$tmp/AndroidManifest.xml"
  fi
  "$tools/aapt2" link -I "$api" --manifest "$tmp/AndroidManifest.xml" -A "$tmp/assets" -o "$tmp/base.apk"
  jar uf "$tmp/base.apk" -C "$tmp/dex" classes.dex
  "$tools/zipalign" -f 4 "$tmp/base.apk" "$tmp/$mode.apk"
  "$tools/zipalign" -c 4 "$tmp/$mode.apk"
  "$tools/aapt2" dump badging "$tmp/$mode.apk" > "$tmp/badging.txt"
  grep -F "package: name='$package' versionCode='$code' versionName='$version'" "$tmp/badging.txt"
  grep -F 'android.permission.REQUEST_INSTALL_PACKAGES' "$tmp/badging.txt"
  unzip -l "$tmp/$mode.apk" | grep 'assets/sync.mjs'
  echo "$mode unsigned packaging check passed"
done
