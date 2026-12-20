@echo off
setlocal
cd /d "%~dp0"

set "NO_PAUSE="
if /i "%~1"=="--no-pause" set "NO_PAUSE=1"

echo ==========================================
echo Compilando Web + Electron (.exe)...
echo ==========================================
call yarn build:exe
if errorlevel 1 (
  echo [ERRO] Falha na compilacao Web / Windows .exe.
  if not defined NO_PAUSE pause
  exit /b 1
)

echo.
echo ==========================================
echo Compilacao Windows concluida com sucesso!
echo - Web:     dist\gamelivemap\browser\
echo - Windows: release\GameLiveMap-0.1.0-portable.exe
echo ==========================================
if not defined NO_PAUSE pause

