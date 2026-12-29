# Puts the compiler (extism-js) and the tools it calls into the folder $1. Fixed versions, checked by hash.
set -euo pipefail
cd "$1"
get() { curl -fsSL "$1" -o "$2" && echo "$3  $2" | sha256sum --check --quiet; }

get https://github.com/extism/js-pdk/releases/download/v1.7.0/extism-js-x86_64-linux-v1.7.0.gz extism-js.gz \
  63b72da2f5e88655522dc21477de549f238a2f40546a69ce4e0fce7e78654035
gunzip extism-js.gz
chmod +x extism-js

get https://github.com/WebAssembly/binaryen/releases/download/version_125/binaryen-version_125-x86_64-linux.tar.gz binaryen.tar.gz \
  7c3bc16599c8274a04d34a504fe4be2047884f900e0e2da2f6fb9cd667183be4
tar xzf binaryen.tar.gz --strip-components=2 binaryen-version_125/bin/wasm-merge binaryen-version_125/bin/wasm-opt
