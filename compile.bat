@echo off
setlocal
cd /d "%~dp0"

set "NO_PAUSE="
if /i "%~1"=="--no-pause" set "NO_PAUSE=1"

echo ==========================================
echo [1/3] Compilando Web + Windows (.exe portatil e instalador)...
echo ==========================================
call "%~dp0compile-exe.bat" --no-pause
if errorlevel 1 (
  if not defined NO_PAUSE pause
  exit /b 1
)

echo.
echo ==========================================
echo [2/3] Sincronizando e compilando Android (.apk)...
echo ==========================================
call "%~dp0compile-app.bat" --no-pause --skip-web
if errorlevel 1 (
  if not defined NO_PAUSE pause
  exit /b 1
)

echo.
echo ==========================================
echo [3/3] Compilacao completa concluida com sucesso!
echo - Web:              dist\gamelivemap\browser\
echo - Windows Portatil: release\GameLiveMap-0.1.0-portable.exe
echo - Windows Setup:    release\GameLiveMap-0.1.0-setup.exe
echo - Android APK:      release\GameLiveMap-0.1.0-android.apk
echo - APK Capacitor:    android\app\build\outputs\apk\debug\app-debug.apk
echo ==========================================
if not defined NO_PAUSE pause
