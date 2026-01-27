#!/bin/bash

echo "Installing dependencies for AI Validator monorepo..."

# Install root dependencies
echo "Installing root dependencies..."
npm install

# Install workspace dependencies
echo "Installing workspace dependencies..."
npm install -ws

# Install specific missing dependencies
echo "Installing missing test dependencies..."
cd apps/worker
npm install --save-dev @types/jest jest ts-jest
npm install bullmq ioredis
cd ../..

# Build packages
echo "Building packages..."
npm run build --workspace=packages/shared
npm run build --workspace=packages/validator-sdk

echo "Dependencies installed successfully!"
echo "Run 'npm run dev' to start development servers"
