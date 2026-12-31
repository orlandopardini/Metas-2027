@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao encontrado. Instale o Node.js 22.16 ou superior.
  pause
  exit /b 1
)
echo Master-Prime (desenvolvimento) em http://localhost:8080
echo Banco local em .dev\metas.db. Para encerrar, pressione Ctrl+C.
node --disable-warning=ExperimentalWarning api\dev.mjs
pause
