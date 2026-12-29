# The compiler only runs on Linux. From this folder:
#   docker run --rm -v "${PWD}:/app:ro" node:24-trixie bash /app/test.sh
set -e
cp -r /app /work && cd /work && rm -rf node_modules
npm ci --silent
mkdir /tools && bash install.sh /tools
PATH="/tools:$PATH" node --test
