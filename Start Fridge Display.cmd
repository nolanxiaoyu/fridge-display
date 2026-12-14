@echo off
setlocal
pushd "%~dp0" || exit /b 1

where npm.cmd >nul 2>nul
if errorlevel 1 (
    echo Install Node.js 24 or later, then open this file again.
    pause
    popd
    exit /b 1
)

if not exist "node_modules\qrcode-generator\dist\qrcode.mjs" (
    echo Installing the pairing QR dependency...
    call npm.cmd ci
    if errorlevel 1 (
        pause
        popd
        exit /b 1
    )
)

call npm.cmd run start:lan -- --open
set "server_exit=%errorlevel%"
if not "%server_exit%"=="0" pause
popd
exit /b %server_exit%
