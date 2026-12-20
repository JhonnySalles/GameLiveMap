@echo off
setlocal
cd /d "%~dp0"

echo Iniciando GameLiveMap Windows (Angular + Electron)...
call yarn dev:desktop
if errorlevel 1 (
  echo Falha ao executar o projeto Windows.
  pause
  exit /b 1
)

