@echo off
setlocal
cd /d "%~dp0"
set "helper=%LOCALAPPDATA%\MannaPrintHelper\app"
set "java=%helper%\runtime\bin\java.exe"
if not exist "%java%" (
  echo Pasang dahulu Manna Print Helper 1.0.10 menggunakan Install.cmd.
  pause
  exit /b 1
)
node.exe desktop\print-helper\qa\run-native-print-smoke.js physical "%java%" "%helper%\app" print-smoke.jar "%TEMP%"
if errorlevel 1 (
  echo Pengujian staging gagal dimulai. Pastikan Microsoft Edge tersedia dan Helper 1.0.10 sudah terpasang.
  pause
  exit /b 1
)
