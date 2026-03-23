@echo off
setlocal

echo Cleaning up...
if exist extension rmdir /s /q extension
if exist villa-code-1.1.0.vsix del villa-code-1.1.0.vsix

echo Creating extension folder...
mkdir extension

echo Copying dist folder...
xcopy /E /I /Y dist extension\dist

echo Copying images folder...
xcopy /E /I /Y images extension\images

echo Copying package.json...
copy package.json extension\

echo Copying .vscodeignore...
copy .vscodeignore extension\

echo Creating VSIX archive...
powershell -Command "Compress-Archive -Path extension -DestinationPath villa-code-1.1.0.zip -Force"
ren villa-code-1.1.0.zip villa-code-1.1.0.vsix

echo Cleaning up...
rmdir /s /q extension

echo.
echo Created: villa-code-1.1.0.vsix
pause
