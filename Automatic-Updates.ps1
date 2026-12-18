# SPDX-License-Identifier: AGPL-3.0-or-later
param([Parameter(Mandatory)][ValidateSet("Enable","Disable")][string]$Mode)
Set-Location $PSScriptRoot
$flags=@($Mode)
& node.exe windows-entry.mjs schedule @flags
exit $LASTEXITCODE
