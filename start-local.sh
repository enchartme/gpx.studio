#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ -d .tooling/cargo/bin ]]; then
    export CARGO_HOME="$PWD/.tooling/cargo"
    export RUSTUP_HOME="$PWD/.tooling/rustup"
    export PATH="$CARGO_HOME/bin:$PATH"
fi
if [[ ! -f wasm/pkg/gpx_wasm_bg.wasm ]]; then
    (cd wasm && wasm-pack build --target bundler --no-opt)
fi
exec npm --prefix website run dev -- --host 127.0.0.1 --port 5190 --strictPort "$@"
