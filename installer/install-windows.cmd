@echo off
setlocal
set "LO_COMBINED_INSTALL=1"
pushd "%~dp0"
if errorlevel 1 exit /b 1
call "UXP\Install-2022plus.cmd"
if errorlevel 1 goto failed
call "UXP\Install-2021.cmd"
if errorlevel 1 goto failed
call "CEP\Install-LayerOrganizer-CEP.cmd"
if errorlevel 1 goto failed
echo INSTALLED 0.10.0 - Restart Photoshop to open the panel.
popd
pause
exit /b 0
:failed
echo INSTALL INCOMPLETE - Check the message above. The installer can be run again.
popd
pause
exit /b 1
