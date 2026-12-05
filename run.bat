@echo off
setlocal
cd /d "%~dp0"

call yarn build:exe
if errorlevel 1 (
  echo Falha ao compilar o executavel.
)
