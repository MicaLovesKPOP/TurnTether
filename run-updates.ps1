# SPDX-License-Identifier: AGPL-3.0-or-later
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
if(Test-Path -LiteralPath 'turntether-private\automatic.enabled'){
  & node.exe update-cli.mjs auto
  exit $LASTEXITCODE
}
