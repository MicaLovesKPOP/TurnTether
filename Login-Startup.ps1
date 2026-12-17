# SPDX-License-Identifier: AGPL-3.0-or-later
param([Parameter(Mandatory)][ValidateSet("Enable","Disable")][string]$Mode)
$ErrorActionPreference="Stop"
$link=Join-Path ([Environment]::GetFolderPath("Startup")) "TurnTether Desktop Live.lnk"
if($Mode -eq "Disable"){
 Remove-Item -LiteralPath $link -ErrorAction SilentlyContinue
 return
}
$shortcut=(New-Object -ComObject WScript.Shell).CreateShortcut($link)
$shortcut.TargetPath=(Get-Command powershell.exe).Source
$shortcut.WorkingDirectory=$PSScriptRoot
$shortcut.Arguments='-NoProfile -WindowStyle Hidden -File "'+(Join-Path $PSScriptRoot 'Desktop-Live.ps1')+'" -AtLogin'
$shortcut.Save()
