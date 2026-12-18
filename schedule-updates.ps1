# SPDX-License-Identifier: AGPL-3.0-or-later
param([Parameter(Mandatory)][ValidateSet("Enable","Disable")][string]$Mode)
$ErrorActionPreference="Stop"
$root=$PWD.Path
$private=Join-Path $root 'turntether-private'
$flag=Join-Path $private 'automatic.enabled'
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$digest=[Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($root.ToLowerInvariant()))
$name="TurnTether Updates $sid "+[BitConverter]::ToString($digest,0,8)
if($Mode -eq "Disable"){
 Remove-Item -LiteralPath $flag -Force -ErrorAction SilentlyContinue
 if(Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue){
   Unregister-ScheduledTask -TaskName $name -Confirm:$false
 }
 return
}
foreach($file in 'release-public.pem','update-config.json','pair.key'){
 if(!(Test-Path -LiteralPath (Join-Path $private $file) -PathType Leaf)){throw "Missing $file"}
}
$runner=Join-Path $root 'run-updates.ps1'
$action=New-ScheduledTaskAction -Execute "$PSHOME\powershell.exe" -Argument ('-NoProfile -NonInteractive -WindowStyle Hidden -File "'+$runner+'"') -WorkingDirectory $root
$trigger=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 10)
$principal=New-ScheduledTaskPrincipal -UserId $sid -LogonType Interactive -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
[IO.File]::WriteAllText($flag,'enabled')
