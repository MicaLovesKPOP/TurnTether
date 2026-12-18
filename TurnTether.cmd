@echo off
rem SPDX-License-Identifier: AGPL-3.0-or-later
cd /d "%~dp0"
node windows-entry.mjs phone
exit /b %errorlevel%
