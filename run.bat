@echo off
setlocal
cd /d "%~dp0"

echo ==========================================
echo [1/2] Compilando e iniciando GameLiveMap Android...
echo ==========================================
call "%~dp0run-android.bat" --no-logcat
if errorlevel 1 (
  echo Falha ao iniciar a versao Android.
  pause
  exit /b 1
)

echo.
echo Abrindo janela do console ao vivo do Android...
start "GameLiveMap - Android Console" cmd /c call "%~dp0run-android.bat" --logcat-only

echo.
echo ==========================================
echo [2/2] Iniciando GameLiveMap Windows (Angular + Electron)...
echo ==========================================
call "%~dp0run-windows.bat"
if errorlevel 1 (
  pause
  exit /b 1
)
