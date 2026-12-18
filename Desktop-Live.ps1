# SPDX-License-Identifier: AGPL-3.0-or-later
param([switch]$AtLogin)
Set-Location $PSScriptRoot
$flags=@()
if($AtLogin){$flags+='-AtLogin'}
& node.exe windows-entry.mjs desktop @flags
exit $LASTEXITCODE
