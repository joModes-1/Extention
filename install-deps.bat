@echo off
echo Installing dependencies for AI Validator monorepo...

echo Installing root dependencies...
call npm install

echo Installing workspace dependencies...
call npm install -ws

echo Installing missing test dependencies...
cd apps\worker
call npm install --save-dev @types/jest jest ts-jest
call npm install bullmq ioredis
cd ..\..

echo Building packages...
call npm run build --workspace=packages/shared
call npm run build --workspace=packages/validator-sdk

echo Dependencies installed successfully!
echo Run 'npm run dev' to start development servers
