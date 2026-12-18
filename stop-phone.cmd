@echo off
rem SPDX-License-Identifier: AGPL-3.0-or-later
rem Keep the installation working directory.
if exist turntether-private type nul > turntether-private\disable-watch
powershell.exe -NoProfile -Command "$f='turntether-private\host.lock';if(Test-Path $f){$n=[int](Get-Content $f);if($n -gt 0){New-Item ('turntether-private\stop-'+$n) -ItemType File -Force | Out-Null}}"
