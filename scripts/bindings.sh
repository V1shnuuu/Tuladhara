#!/usr/bin/env bash
# Regenerate TypeScript contract bindings from the release wasm and normalize
# their manifests to the workspace pins.
set -euo pipefail
cd "$(dirname "$0")/.."

stellar contract build
for pair in remittance:remittance receipts:receipts rate_guard:rate-guard; do
  wasm="${pair%%:*}"
  name="${pair##*:}"
  dir="packages/bindings/$name"
  pnpm --filter @tuladhara/scripts exec stellar-contract-bindings-typescript \
    --wasm "$PWD/target/wasm32v1-none/release/$wasm.wasm" \
    --output-dir "$PWD/$dir" --overwrite
  rm -f "$dir/.gitignore" "$dir/README.md"
  cat > "$dir/tsconfig.json" <<JSON
{
  "compilerOptions": {
    "target": "ES2023",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "declaration": true,
    "skipLibCheck": true,
    "rootDir": "src",
    "outDir": "dist"
  },
  "include": ["src"]
}
JSON
  cat > "$dir/package.json" <<JSON
{
  "name": "@tuladhara/bindings-$name",
  "version": "0.1.0",
  "private": true,
  "author": "V1shnuuu",
  "license": "MIT",
  "type": "module",
  "exports": { ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" } },
  "scripts": { "build": "tsc" },
  "dependencies": { "@stellar/stellar-sdk": "17.5.0", "buffer": "6.0.3" }
}
JSON
done
