@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

set "NO_LOGCAT="
set "LOGCAT_ONLY="
for %%A in (%*) do (
  if /i "%%~A"=="--no-logcat" set "NO_LOGCAT=1"
  if /i "%%~A"=="--logcat-only" set "LOGCAT_ONLY=1"
)

if not defined ANDROID_HOME (
  if defined ANDROID_SDK_ROOT (
    set "ANDROID_HOME=%ANDROID_SDK_ROOT%"
  ) else if exist "%LOCALAPPDATA%\Android\Sdk" (
    set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
  )
)

rem Resolve caminho explicito do adb.exe (evita problemas com parenteses no PATH do cmd.exe)
set "ADB_EXE="
for /f "delims=" %%A in ('where adb 2^>nul') do if not defined ADB_EXE set "ADB_EXE=%%A"
if not defined ADB_EXE if defined ANDROID_HOME if exist "%ANDROID_HOME%\platform-tools\adb.exe" set "ADB_EXE=%ANDROID_HOME%\platform-tools\adb.exe"
if not defined ADB_EXE if defined ANDROID_SDK_ROOT if exist "%ANDROID_SDK_ROOT%\platform-tools\adb.exe" set "ADB_EXE=%ANDROID_SDK_ROOT%\platform-tools\adb.exe"
if not defined ADB_EXE if exist "%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe" set "ADB_EXE=%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe"

rem Resolve caminho explicito do emulator.exe
set "EMULATOR_EXE="
for /f "delims=" %%A in ('where emulator 2^>nul') do if not defined EMULATOR_EXE set "EMULATOR_EXE=%%A"
if not defined EMULATOR_EXE if defined ANDROID_HOME if exist "%ANDROID_HOME%\emulator\emulator.exe" set "EMULATOR_EXE=%ANDROID_HOME%\emulator\emulator.exe"
if not defined EMULATOR_EXE if defined ANDROID_SDK_ROOT if exist "%ANDROID_SDK_ROOT%\emulator\emulator.exe" set "EMULATOR_EXE=%ANDROID_SDK_ROOT%\emulator\emulator.exe"
if not defined EMULATOR_EXE if exist "%LOCALAPPDATA%\Android\Sdk\emulator\emulator.exe" set "EMULATOR_EXE=%LOCALAPPDATA%\Android\Sdk\emulator\emulator.exe"

if defined LOGCAT_ONLY goto attach_console

echo ==========================================
echo [1/3] Compilando Web, sincronizando Capacitor e gerando APK...
echo ==========================================
call yarn build:android
if errorlevel 1 (
  echo [ERRO] Falha ao compilar a versao Android.
  pause
  exit /b 1
)

if not defined ADB_EXE (
  echo [ERRO] "adb.exe" nao encontrado no PATH, em ANDROID_HOME="%ANDROID_HOME%", ANDROID_SDK_ROOT="%ANDROID_SDK_ROOT%" nem em "%LOCALAPPDATA%\Android\Sdk\platform-tools".
  echo APK gerado em: android\app\build\outputs\apk\debug\app-debug.apk
  pause
  exit /b 1
)

echo.
echo ==========================================
echo [2/3] Verificando dispositivo / emulador Android...
echo Usando ADB: !ADB_EXE!
echo ==========================================
set "HAS_DEVICE="
for /f "skip=1 tokens=1,2" %%A in ('""!ADB_EXE!" devices" 2^>nul') do (
  if "%%B"=="device" set "HAS_DEVICE=1"
)
if defined HAS_DEVICE goto install_app

if not defined EMULATOR_EXE (
  echo [AVISO] Nenhum celular conectado via ADB e "emulator.exe" nao encontrado.
  echo APK gerado em: android\app\build\outputs\apk\debug\app-debug.apk
  pause
  exit /b 1
)

set "FIRST_AVD="
for /f "usebackq delims=" %%A in (`""!EMULATOR_EXE!" -list-avds" 2^>nul`) do (
  if not defined FIRST_AVD set "FIRST_AVD=%%A"
)

if not defined FIRST_AVD (
  echo [AVISO] Nenhum celular conectado via ADB e nenhum AVD configurado.
  echo Conecte um dispositivo com Depuracao USB ativada ou crie um emulador no Android Studio.
  echo APK gerado em: android\app\build\outputs\apk\debug\app-debug.apk
  pause
  exit /b 1
)

echo Nenhum dispositivo conectado. Iniciando emulador "!FIRST_AVD!"...
start "" "!EMULATOR_EXE!" -avd "!FIRST_AVD!"
echo Aguardando dispositivo ficar online...
"!ADB_EXE!" wait-for-device

set /a BOOT_TRIES=0
:wait_boot
set "BOOT_COMPLETED="
for /f "usebackq delims=" %%B in (`""!ADB_EXE!" shell getprop sys.boot_completed" 2^>nul`) do set "BOOT_COMPLETED=%%B"
if "!BOOT_COMPLETED!"=="1" goto install_app

set /a BOOT_TRIES+=1
if !BOOT_TRIES! GEQ 60 (
  echo [ERRO] Tempo limite aguardando inicializacao do emulador Android.
  pause
  exit /b 1
)
timeout /t 2 /nobreak >nul
goto wait_boot

:install_app
echo.
echo ==========================================
echo [3/3] Instalando e abrindo GameLiveMap no Android...
echo ==========================================
"!ADB_EXE!" install -r "android\app\build\outputs\apk\debug\app-debug.apk"
if errorlevel 1 (
  echo [ERRO] Falha ao instalar o APK no dispositivo/emulador.
  pause
  exit /b 1
)

"!ADB_EXE!" logcat -c >nul 2>&1
"!ADB_EXE!" shell am start -n com.gamelivemap.app/.MainActivity
if errorlevel 1 (
  echo [ERRO] APK instalado, mas falhou ao iniciar a MainActivity.
  pause
  exit /b 1
)

if defined NO_LOGCAT (
  echo GameLiveMap Android iniciado com sucesso!
  exit /b 0
)

:attach_console
if not defined ADB_EXE (
  echo [ERRO] "adb.exe" nao encontrado para exibir o console do Android.
  pause
  exit /b 1
)

set "APP_PID="
set /a PID_TRIES=0
:wait_pid
for /f "usebackq delims=" %%P in (`""!ADB_EXE!" shell pidof -s com.gamelivemap.app" 2^>nul`) do set "APP_PID=%%P"
if defined APP_PID goto start_logcat
set /a PID_TRIES+=1
if !PID_TRIES! GEQ 10 goto fallback_logcat
timeout /t 1 /nobreak >nul
goto wait_pid

:start_logcat
echo.
echo ==========================================
echo Console ao vivo do GameLiveMap Android (PID !APP_PID!)
echo Pressione Ctrl+C para encerrar o console de logs.
echo ==========================================
"!ADB_EXE!" logcat -v time --pid=!APP_PID!
goto end_logcat

:fallback_logcat
echo.
echo ==========================================
echo Console ao vivo do GameLiveMap Android (Capacitor / WebView)
echo Pressione Ctrl+C para encerrar o console de logs.
echo ==========================================
"!ADB_EXE!" logcat -v time Capacitor:V Capacitor/Console:V chromium:V AndroidRuntime:E *:S

:end_logcat
pause
