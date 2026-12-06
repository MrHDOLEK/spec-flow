#!/bin/bash
set -eu
repo_root="$(cd "$(dirname "$0")/../.." && pwd -P)"
obsidian_files="$repo_root/workflow/obsidian"
vault="${1:-${SPEC_VAULT_DIR:-$HOME/Library/Mobile Documents/iCloud~md~obsidian/Documents/Manager}}"
mkdir -p "$vault/.obsidian/plugins" "$vault/Boards" "$vault/Tickets" "$vault/Knowledge"

registry="$HOME/Library/Application Support/obsidian/obsidian.json"
if [ -f "$registry" ]; then
  python3 -I - "$registry" "$vault" <<'PY'
import json, secrets, sys, time
registry, vault = sys.argv[1], sys.argv[2]
with open(registry) as handle:
    data = json.load(handle)
vaults = data.setdefault("vaults", {})
if not any(entry.get("path") == vault for entry in vaults.values()):
    vaults[secrets.token_hex(8)] = {"path": vault, "ts": int(time.time() * 1000)}
    with open(registry, "w") as handle:
        json.dump(data, handle)
    print("vault: registered")
else:
    print("vault: already registered")
PY
else
  echo "vault: Obsidian has not run yet, open the folder once: $vault"
fi

install_plugin() {
  plugin_id="$1"; release_repo="$2"; tag="$3"
  plugin_dir="$vault/.obsidian/plugins/$plugin_id"
  mkdir -p "$plugin_dir"
  current="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1])).get("version",""))' "$plugin_dir/manifest.json" 2>/dev/null || true)"
  if [ "$current" != "$tag" ]; then
    for asset in main.js manifest.json styles.css; do
      curl -fsSL "https://github.com/$release_repo/releases/download/$tag/$asset" -o "$plugin_dir/$asset"
    done
    echo "$plugin_id plugin: $tag installed"
  else
    echo "$plugin_id plugin: $tag already installed"
  fi
}
install_plugin obsidian-kanban mgmeyers/obsidian-kanban "$(tr -d '[:space:]' < "$obsidian_files/kanban.version")"
install_plugin cli-rest-mcp dsebastien/obsidian-cli-rest "$(tr -d '[:space:]' < "$obsidian_files/cli-rest-mcp.version")"

plugins_file="$vault/.obsidian/community-plugins.json"
python3 -I - "$plugins_file" obsidian-kanban cli-rest-mcp <<'PY'
import json, os, sys
path, wanted = sys.argv[1], sys.argv[2:]
enabled = json.load(open(path)) if os.path.exists(path) else []
missing = [plugin for plugin in wanted if plugin not in enabled]
if missing:
    enabled.extend(missing)
    with open(path, "w") as handle:
        json.dump(enabled, handle)
PY

python3 -I - "$vault/.obsidian/plugins/cli-rest-mcp/data.json" rename move <<'PY'
import json, os, sys
path, blocked = sys.argv[1], sys.argv[2:]
settings = json.load(open(path)) if os.path.exists(path) else {}
current = settings.get("blockedCommands", [])
missing = [command for command in blocked if command not in current]
if missing:
    settings["blockedCommands"] = current + missing
    with open(path, "w") as handle:
        json.dump(settings, handle, indent=2)
print("cli-rest-mcp blocked commands: " + ", ".join(settings["blockedCommands"]))
PY

cp "$obsidian_files/Repos.base" "$vault/Boards/Repos.base"
echo "Repos.base: in place"
cp "$obsidian_files/Knowledge.base" "$vault/Knowledge/Knowledge.base"
echo "Knowledge.base: in place"
if [ -e "$vault/.obsidian/graph.json" ]; then
  echo "graph.json: kept, Obsidian rewrites it as the owner adjusts the view"
else
  cp "$obsidian_files/graph.json" "$vault/.obsidian/graph.json"
  echo "graph.json: in place"
fi
