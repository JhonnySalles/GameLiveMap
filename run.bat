@echo off
setlocal
cd /d "%~dp0"

echo Iniciando GameLiveMap em modo de execucao (Angular + Electron)...
call yarn dev:desktop
if errorlevel 1 (
  echo Falha ao executar o projeto.
  pause
  exit /b 1
)
