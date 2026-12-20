@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"

set "NO_PAUSE="
set "SKIP_WEB="
for %%A in (%*) do (
  if /i "%%~A"=="--no-pause" set "NO_PAUSE=1"
  if /i "%%~A"=="--skip-web" set "SKIP_WEB=1"
)

if not defined ANDROID_HOME (
  if defined ANDROID_SDK_ROOT (
    set "ANDROID_HOME=%ANDROID_SDK_ROOT%"
  ) else if exist "%LOCALAPPDATA%\Android\Sdk" (
    set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
  )
)

if not defined ANDROID_HOME (
  echo [ERRO] SDK Android nao encontrado ^(ANDROID_HOME, ANDROID_SDK_ROOT ou %LOCALAPPDATA%\Android\Sdk^).
  if not defined NO_PAUSE pause
  exit /b 1
)

if not defined ANDROID_SDK_ROOT set "ANDROID_SDK_ROOT=%ANDROID_HOME%"

if not exist "android\local.properties" (
  set "SDK_ESCAPED=%ANDROID_HOME:\=/%"
  > "android\local.properties" echo sdk.dir=!SDK_ESCAPED!
  echo [INFO] Gerado android\local.properties com sdk.dir=!SDK_ESCAPED!
)

echo ==========================================
echo Sincronizando e compilando Android (.apk)...
echo Usando ANDROID_HOME: %ANDROID_HOME%
echo ==========================================
if defined SKIP_WEB (
  call npx cap sync android
  if errorlevel 1 (
    echo [ERRO] Falha ao sincronizar assets Capacitor Android.
    if not defined NO_PAUSE pause
    exit /b 1
  )
  pushd android
  call gradlew.bat assembleDebug
  set "GRADLE_EXIT=!ERRORLEVEL!"
  popd
  if not "!GRADLE_EXIT!"=="0" (
    echo [ERRO] Falha na compilacao Gradle do Android .apk.
    if not defined NO_PAUSE pause
    exit /b 1
  )
) else (
  call yarn build:android
  if errorlevel 1 (
    echo [ERRO] Falha na compilacao Android .apk.
    if not defined NO_PAUSE pause
    exit /b 1
  )
)

set "APK_DEBUG=android\app\build\outputs\apk\debug\app-debug.apk"
if not exist "%APK_DEBUG%" (
  echo [ERRO] APK nao encontrado em %APK_DEBUG%.
  if not defined NO_PAUSE pause
  exit /b 1
)

if not exist "release" mkdir "release"
copy /Y "%APK_DEBUG%" "release\GameLiveMap-0.1.0-android.apk" >nul
if errorlevel 1 (
  echo [ERRO] Falha ao copiar APK para release\GameLiveMap-0.1.0-android.apk.
  if not defined NO_PAUSE pause
  exit /b 1
)

echo.
echo ==========================================
echo Compilacao Android concluida com sucesso!
echo - APK Debug:   %APK_DEBUG%
echo - APK Release: release\GameLiveMap-0.1.0-android.apk
echo ==========================================
if not defined NO_PAUSE pause
