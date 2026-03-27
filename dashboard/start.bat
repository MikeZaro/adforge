@echo off
echo.
echo Starting Mamba Dashboard...
echo.
echo Installing dependencies (if needed)...
call npm install > nul 2>&1

echo.
if /I "%1"=="ui" (
  echo Starting UI-only server on http://localhost:3000
  echo Automation disabled for this session
  echo Press Ctrl+C to stop
  echo.
  set MAMBA_AUTOMATION=0
  node server.js
  goto :eof
)

if /I "%1"=="embedded" (
  echo Starting embedded dashboard on http://localhost:3000
  echo Automation enabled inside dashboard process
  echo Press Ctrl+C to stop
  echo.
  set MAMBA_AUTOMATION=1
  node server.js
  goto :eof
)

echo Starting UI-only server on http://localhost:3000
echo Press Ctrl+C to stop
echo.
set MAMBA_AUTOMATION=0
node server.js
