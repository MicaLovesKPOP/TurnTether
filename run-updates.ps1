# SPDX-License-Identifier: AGPL-3.0-or-later
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
if(!(Test-Path -LiteralPath 'turntether-private\automatic.enabled')){exit 0}
# Avoid loading the private runtime and hashing the full bundle for a quiet tick.
try {
  $last=Get-Content -Raw -LiteralPath 'turntether-private\automatic-status.json' | ConvertFrom-Json
  $journal=Get-Content -Raw -LiteralPath 'turntether-private\updates\journal.json' | ConvertFrom-Json
  $now=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  if($last.phase -eq 'current' -and $journal.phase -eq 'complete' -and $last.nextCheck -gt $now -and ($last.nextCheck-$now) -le 21600000){exit 0}
} catch { }
& node.exe update-cli.mjs auto
exit $LASTEXITCODE
