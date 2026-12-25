# Source from the repo root: keeps every cache and temp file inside the repo.
export TMPDIR="$PWD/.tmp" UV_CACHE_DIR="$PWD/.cache/uv" PIP_CACHE_DIR="$PWD/.cache/pip"
export XDG_CONFIG_HOME="$PWD/.cache/config" XDG_CACHE_HOME="$PWD/.cache/xdg"
export npm_config_cache="$PWD/.cache/npm" PLAYWRIGHT_BROWSERS_PATH="$PWD/.cache/playwright"
export npm_config_update_notifier=false POWERSHELL_TELEMETRY_OPTOUT=1
mkdir -p "$TMPDIR" "$XDG_CONFIG_HOME"
