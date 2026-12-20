@echo off
setlocal
cd /d "%~dp0"

set "NO_PAUSE="
if /i "%~1"=="--no-pause" set "NO_PAUSE=1"

echo ==========================================
echo Sincronizando e compilando Android (.apk)...
echo ==========================================
call yarn build:android
if errorlevel 1 (
  echo [ERRO] Falha na compilacao Android .apk.
  if not defined NO_PAUSE pause
  exit /b 1
)

echo.
echo ==========================================
echo Compilacao Android concluida com sucesso!
echo - Android: android\app\build\outputs\apk\debug\app-debug.apk
echo ==========================================
if not defined NO_PAUSE pause

