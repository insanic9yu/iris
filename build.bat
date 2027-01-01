@echo off
rem Build Iris: creates the Windows installer (NSIS) in the folder dist\
rem Usage: double-click or "build.bat" in the console. "build.bat notest" skips the tests.
setlocal
cd /d "%~dp0"

where npm >nul 2>nul || (echo Node.js/npm not found. Please install Node.js first. & goto :fail)

if not exist node_modules (
  echo [1/4] Installing dependencies ...
  call npm install || goto :fail
) else (
  echo [1/4] Dependencies present.
)

rem Rust helpers: iris-helper.exe (Guide button, focus, freezing, processes, popup guard) and
rem iris-elevate.exe (install/uninstall/end with admin rights). None of that works without them.
rem Needs Rust (rustup) and the "Visual Studio Build Tools" with "Desktop development with C++" (for link.exe).
echo [2/4] Building the Rust helpers ...
if not exist helper\target\release mkdir helper\target\release
where cargo >nul 2>nul || (echo Rust/cargo not found. Please install Rust: https://rustup.rs & goto :fail)
cargo build --release --manifest-path helper\Cargo.toml || (echo Rust helpers not built. & goto :fail)

if /i "%~1"=="notest" (
  echo [3/4] Tests skipped.
) else (
  echo [3/4] Running tests ...
  call npm test || (echo Tests failed, build aborted. & goto :fail)
)

echo [4/4] Building ...
call npm run build || goto :fail

echo.
echo Done. Installer and unpacked app are in:
echo   %~dp0dist
start "" "%~dp0dist"
pause
exit /b 0

:fail
echo.
echo Build failed.
pause
exit /b 1
