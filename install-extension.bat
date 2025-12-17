@echo off
echo ============================================
echo Installing AI Validator Extension in Windsurf
echo ============================================
echo.

REM Check if vsce is installed
echo Checking for vsce...
where vsce >nul 2>&1
if %errorlevel% neq 0 (
    echo Installing vsce...
    npm install -g @vscode/vsce
)

echo.
echo Building and packaging extension...
cd extensions\vscode

REM Package the extension
echo Creating VSIX package...
vsce package --no-dependencies

echo.
echo ============================================
echo Extension packaged successfully!
echo.
echo To install in Windsurf:
echo 1. Open Windsurf
echo 2. Press Ctrl+Shift+P to open command palette
echo 3. Type "Extensions: Install from VSIX..."
echo 4. Navigate to: %cd%
echo 5. Select: ai-validator-vscode-1.0.0.vsix
echo 6. Reload Windsurf when prompted
echo.
echo After installation, configure these settings:
echo   - aiValidator.apiUrl: http://localhost:3000
echo   - aiValidator.apiKey: test-api-key
echo   - aiValidator.autoFixEnabled: true
echo   - aiValidator.autoValidate: true
echo ============================================
pause
