@echo off
rem SPDX-License-Identifier: AGPL-3.0-or-later
cd /d "%~dp0"
powershell.exe -NoProfile -File "%~dp0Desktop-Live.ps1"
if errorlevel 1 pause
