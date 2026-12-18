# SPDX-License-Identifier: AGPL-3.0-or-later
param([switch]$Pilot)
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$build=Join-Path $PWD '.lab-tmp\apk'
if($Pilot){$build=Join-Path $PWD '.lab-tmp\pilot-apk'}
$env:TEMP=$build
$env:TMP=$build
$env:JAVA_TOOL_OPTIONS="-Xmx256m -XX:ActiveProcessorCount=2 -Djava.io.tmpdir=$build"
$sdk=Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$tools="$sdk\build-tools\36.0.0"
$api="$sdk\platforms\android-36\android.jar"
function Run-Tool($exe){ & $exe @args; if($LASTEXITCODE){throw "Build failed in $exe"} }
New-Item -ItemType Directory -Force "$build\classes","$build\assets","$build\dex" |Out-Null
Copy-Item LICENSE,index.html,routes.mjs,wire.mjs,phone.mjs,quota.mjs,sync.mjs "$build\assets" -Force
Run-Tool javac.exe -encoding UTF-8 -source 11 -target 11 -classpath $api -d "$build\classes" Main.java
Run-Tool jar.exe cf "$build\main.jar" -C "$build\classes" .
Run-Tool java.exe -cp "$tools\lib\d8.jar" com.android.tools.r8.D8 --min-api 29 --lib $api --output "$build\dex" "$build\main.jar"
$manifest="AndroidManifest.xml"
if($Pilot){
 $manifest=Join-Path $build "AndroidManifest.xml"
 $xml=[IO.File]::ReadAllText((Join-Path $PWD 'AndroidManifest.xml'))
 $xml=$xml.Replace('package="dev.turntether.phone"','package="dev.turntether.pilot"').Replace('android:name=".Main"','android:name="dev.turntether.phone.Main"').Replace('android:label="TurnTether"','android:label="TurnTether Pilot"')
 [IO.File]::WriteAllText($manifest,$xml)
}
Run-Tool "$tools\aapt2.exe" link -I $api --manifest $manifest -A "$build\assets" -o "$build\base.apk"
Run-Tool jar.exe uf "$build\base.apk" -C "$build\dex" classes.dex
Run-Tool "$tools\zipalign.exe" -f 4 "$build\base.apk" "$build\aligned.apk"
$keyDir=Join-Path $PWD "turntether-keys"
New-Item -ItemType Directory -Force $keyDir|Out-Null
$who=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
Run-Tool icacls.exe $keyDir /inheritance:r /grant:r "*${who}:(OI)(CI)F"
$key="$keyDir\preview.p12"
$pw="$keyDir\preview.pass"
if(!(Test-Path $key)){
 [IO.File]::WriteAllText($pw,([guid]::NewGuid().ToString('N')+[guid]::NewGuid().ToString('N')))
 keytool.exe -genkeypair -keystore $key -storepass:file $pw -alias preview -dname "CN=TurnTether private preview" -keyalg RSA -keysize 2048 -validity 7300
 if($LASTEXITCODE){throw "Key generation failed"}
}
Run-Tool java.exe -jar "$tools\lib\apksigner.jar" sign --ks $key --ks-pass "file:$pw" --out "$build\TurnTether.apk" "$build\aligned.apk"
Run-Tool java.exe -jar "$tools\lib\apksigner.jar" verify --verbose "$build\TurnTether.apk"
Get-FileHash "$build\TurnTether.apk"|fl Hash
