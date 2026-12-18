# SPDX-License-Identifier: AGPL-3.0-or-later
param([switch]$AtLogin)
$ErrorActionPreference='Stop'

$private=Join-Path $PWD 'turntether-private'
$node=$env:TT_NODE
$pkg=Get-AppxPackage OpenAI.Codex
if(!$pkg){throw 'Install and sign in to Codex Desktop first.'}
$user=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if($user.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Launch without administrator privileges.'}
if(!(Test-Path "$private\pair.key") -or !(Test-Path "$private\account")){
 throw 'Run TurnTether.cmd first and pair your phone.'
}
if(!(Test-Path "$PSScriptRoot\node_modules\ws\package.json")){throw 'Run npm ci --ignore-scripts first.'}
$env:TMP=$env:TEMP=Join-Path $env:LOCALAPPDATA 'Temp'
$exe=$pkg.InstallLocation+'\app\resources\codex.exe'
$lock="$private\host.lock"
if(!(Test-Path $lock) -or !(Get-Process -Id ([int](Get-Content $lock)) -ErrorAction SilentlyContinue)){
 Remove-Item "$private\disable-watch" -ErrorAction SilentlyContinue
 Start-Process $node -WorkingDirectory $PWD -WindowStyle Hidden -ArgumentList @(('"'+$PSScriptRoot+'\host-watch.mjs"'),('"'+$exe+'"'))
}
if(Get-Process ChatGPT -ErrorAction SilentlyContinue){
 Write-Host 'Desktop is already running. Existing work was left alone. For Live, quit via File > Quit and run this again.'
 if(!$AtLogin){exit 1}
 return
}
if($pkg.Version -eq '26.1212.5555.0'){
 $process=Start-Process $node -WorkingDirectory $PWD -WindowStyle Hidden -ArgumentList ('"'+$PSScriptRoot+'\desktop-live.mjs"') -PassThru
 for($i=0;$i -lt 60;$i++){
  Start-Sleep -Milliseconds 500
  if($process.HasExited){break}
  if((Get-Content "$private\desktop.status" -ErrorAction SilentlyContinue) -eq 'Desktop Live connected' -and (Get-Process ChatGPT -ErrorAction SilentlyContinue)){return}
 }
 if(!$process.HasExited){Write-Warning 'Still waiting for Desktop. Check turntether-private\desktop.status.';exit 1}
 if($process.ExitCode -eq 0){return}
}
if(!(Get-Process ChatGPT -ErrorAction SilentlyContinue)){
 Start-Process explorer.exe -ArgumentList ('shell:AppsFolder\'+$pkg.PackageFamilyName+'!App')
}
Write-Warning 'Live unavailable. Using ordinary Desktop. Check version and turntether-private\desktop.status.'
exit 1
