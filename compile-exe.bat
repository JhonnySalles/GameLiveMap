@echo off
setlocal
cd /d "%~dp0"

set "NO_PAUSE="
if /i "%~1"=="--no-pause" set "NO_PAUSE=1"

if not exist "build\icon.ico" (
  echo Gerando icones do projeto...
  call yarn icon:gen
  if errorlevel 1 (
    echo [ERRO] Falha ao gerar build\icon.ico.
    if not defined NO_PAUSE pause
    exit /b 1
  )
)

echo ==========================================
echo Compilando Web + Electron (.exe portatil e instalador)...
echo ==========================================
call yarn build:exe
if errorlevel 1 (
  echo [ERRO] Falha na compilacao Web / Windows .exe.
  if not defined NO_PAUSE pause
  exit /b 1
)

if not exist "release\GameLiveMap-0.1.0-portable.exe" (
  echo [ERRO] Executavel portatil nao encontrado em release\GameLiveMap-0.1.0-portable.exe.
  if not defined NO_PAUSE pause
  exit /b 1
)

if not exist "release\GameLiveMap-0.1.0-setup.exe" (
  echo [ERRO] Instalador nao encontrado em release\GameLiveMap-0.1.0-setup.exe.
  if not defined NO_PAUSE pause
  exit /b 1
)

echo.
echo ==========================================
echo Compilacao Windows concluida com sucesso!
echo - Web:               dist\gamelivemap\browser\
echo - Windows Portatil:  release\GameLiveMap-0.1.0-portable.exe
echo - Windows Setup:     release\GameLiveMap-0.1.0-setup.exe
echo ==========================================
if not defined NO_PAUSE pause
