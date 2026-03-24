@echo off
echo.
echo Starting Mamba Dashboard...
echo.
echo Installing dependencies (if needed)...
call npm install > nul 2>&1

echo.
echo Starting server on http://localhost:3000
echo Press Ctrl+C to stop
echo.
node server.js
