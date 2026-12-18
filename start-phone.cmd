@echo off
rem SPDX-License-Identifier: AGPL-3.0-or-later
rem Keep the installation working directory.
set "TEMP=%CD%\.lab-tmp"
set "TMP=%TEMP%"
if not exist ".lab-tmp" mkdir ".lab-tmp"
for /f "delims=" %%i in ('powershell.exe -NoProfile -Command "(Get-AppxPackage OpenAI.Codex).InstallLocation"') do set "TTEXE=%%i\app\resources\codex.exe"
if not exist "%TTEXE%" (
 echo Could not find the installed Codex app.
 pause
 exit /b 1
)
if not exist turntether-private mkdir turntether-private
powershell.exe -NoProfile -Command "$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value; icacls.exe 'turntether-private' /inheritance:r /grant:r ('*'+$sid+':(OI)(CI)F') | Out-Null; exit $LASTEXITCODE"
if errorlevel 1 exit /b 1
"%TT_NODE%" host.mjs "%TTEXE%" --pair
if errorlevel 1 exit /b 1
echo Keep this window open. Minimize it after pairing.
"%TT_NODE%" host.mjs "%TTEXE%" --serve
pause