@echo off
setlocal
cd /d "%~dp0"

echo ==========================================
echo [1/3] Compilando Web + Electron (.exe)...
echo ==========================================
call yarn build:exe
if errorlevel 1 (
  echo [ERRO] Falha na compilacao Web / Windows .exe.
  pause
  exit /b 1
)

echo.
echo ==========================================
echo [2/3] Sincronizando e compilando Android (.apk)...
echo ==========================================
call yarn build:android
if errorlevel 1 (
  echo [ERRO] Falha na compilacao Android .apk.
  pause
  exit /b 1
)

echo.
echo ==========================================
echo [3/3] Compilacao concluida com sucesso!
echo - Web:     dist\gamelivemap\browser\
echo - Windows: release\GameLiveMap-0.1.0-portable.exe
echo - Android: android\app\build\outputs\apk\debug\app-debug.apk
echo ==========================================
pause

