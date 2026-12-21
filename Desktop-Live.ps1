# SPDX-License-Identifier: AGPL-3.0-or-later
param([switch]$AtLogin)
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$private=Join-Path $PWD 'turntether-private'
$node=(Get-Command node.exe).Source
$pkg=Get-AppxPackage OpenAI.Codex
if(!$pkg){throw 'Install and sign in to Codex Desktop first.'}
$user=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if($user.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Launch without administrator privileges.'}
if(!(Test-Path "$private\pair.key") -or !(Test-Path "$private\account")){
 throw 'Run TurnTether.cmd first and pair your phone.'
}
if(!(Test-Path 'node_modules\ws\package.json')){throw 'Run npm ci --ignore-scripts first.'}
$env:TMP=$env:TEMP=Join-Path $env:LOCALAPPDATA 'Temp'
$exe=$pkg.InstallLocation+'\app\resources\codex.exe'
$lock="$private\host.lock"
if(!(Test-Path $lock) -or !(Get-Process -Id ([int](Get-Content $lock)) -ErrorAction SilentlyContinue)){
 Remove-Item "$private\disable-watch" -ErrorAction SilentlyContinue
 Start-Process $node -WorkingDirectory $PWD -WindowStyle Hidden -ArgumentList @('host-watch.mjs',('"'+$exe+'"'))
}
if(Get-Process ChatGPT -ErrorAction SilentlyContinue){
 & $node --input-type=module -e "import {desktopClient} from './live-link.mjs';try{const s=await desktopClient('turntether-private')({action:'status'});process.exitCode=s.connected?0:1}catch{process.exitCode=1}"
 if($LASTEXITCODE -eq 0){Write-Host 'Desktop Live is already connected.';return}
 'Ordinary Desktop or disconnected. Quit Desktop and run Desktop-Live.cmd when idle.' | Set-Content "$private\desktop.status" -Encoding ASCII
 Write-Host 'Desktop is already running. Existing work was left alone. For Live, quit via File > Quit and run this again.'
 if(!$AtLogin){exit 1}
 return
}
if((Test-Path -LiteralPath $exe) -and (Test-Path -LiteralPath "$($pkg.InstallLocation)\app\ChatGPT.exe")){
 $process=Start-Process $node -WorkingDirectory $PWD -WindowStyle Hidden -ArgumentList 'desktop-live.mjs' -PassThru
 for($i=0;$i -lt 80;$i++){
  Start-Sleep -Milliseconds 500
  if($process.HasExited){break}
  if((Get-Content "$private\desktop.lock" -ErrorAction SilentlyContinue) -eq "$($process.Id)" -and (Get-Content "$private\desktop.status" -ErrorAction SilentlyContinue) -eq 'Desktop Live connected' -and (Get-Process ChatGPT -ErrorAction SilentlyContinue)){return}
 }
 if(!$process.HasExited){Write-Warning 'Still waiting for Desktop. Check turntether-private\desktop.status.';exit 1}
 if($process.ExitCode -eq 0){return}
}
if(!(Get-Process ChatGPT -ErrorAction SilentlyContinue)){
 Start-Process explorer.exe -ArgumentList ('shell:AppsFolder\'+$pkg.PackageFamilyName+'!App')
}
Write-Warning 'Live unavailable. Using ordinary Desktop. Check account and turntether-private\desktop.status.'
exit 1
