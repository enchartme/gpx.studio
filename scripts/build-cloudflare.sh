#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# These values are compiled into the browser bundle, not read from Worker bindings.
required=(PUBLIC_SUPABASE_URL PUBLIC_SUPABASE_ANON_KEY PUBLIC_MAPBOX_STYLE PUBLIC_MAPBOX_ACCESS_TOKEN)
for key in "${required[@]}"; do
    if [[ -z "${!key:-}" ]]; then
        echo "Missing Cloudflare build variable: $key" >&2
        exit 1
    fi
done
export BASE_PATH=''
export PUBLIC_GRAPHHOPPER_URL='/api/routing/route'
export PUBLIC_SUPABASE_AUTH_PROVIDERS="${PUBLIC_SUPABASE_AUTH_PROVIDERS:-google}"
export PUBLIC_MAPTILER_KEY="${PUBLIC_MAPTILER_KEY:-}"

# Keep tool installation inside this checkout, including on the Cloudflare build machine.
export CARGO_HOME="${CARGO_HOME:-$PWD/.tooling/cargo}"
export RUSTUP_HOME="${RUSTUP_HOME:-$PWD/.tooling/rustup}"
export PATH="$CARGO_HOME/bin:$PATH"
if ! command -v rustup >/dev/null 2>&1; then
    installer=$(mktemp)
    trap 'rm -f "$installer"' EXIT
    curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location --retry 3 https://sh.rustup.rs --output "$installer"
    sh "$installer" -y --no-modify-path --profile minimal --default-toolchain none
    rm -f "$installer"
    trap - EXIT
fi
# rust-toolchain.toml pins Rust and installs the wasm target through rustup.
rustup show active-toolchain
rustc --version
cargo test --locked

if command -v wasm-pack >/dev/null 2>&1 && [[ "$(wasm-pack --version)" == 'wasm-pack 0.15.1' ]]; then
    (cd wasm && wasm-pack build --target bundler --no-opt --locked)
else
    # Official npm installer downloads a prebuilt tool rather than compiling wasm-pack.
    (cd wasm && npm exec --yes --package=wasm-pack@0.15.1 -- wasm-pack build --target bundler --no-opt --locked)
fi

# wasm/pkg must exist before npm resolves website's local gpx-wasm dependency.
npm ci
npm ci --prefix website
npm test --prefix website
npm run check --prefix website
npm run build --prefix website
# Validate the complete Worker + assets without publishing it.
npm run deploy -- --dry-run --outdir .wrangler/dry-run
