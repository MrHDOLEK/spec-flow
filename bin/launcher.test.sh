#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd -P)"
project="$(dirname "$here")"
launcher="$here/spec-run"
version="$(< "$project/.nvmrc")"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
tmp="$(cd "$tmp" && pwd -P)"
log="$tmp/calls.log"
stubs="$tmp/stubs"
brew_prefix="$tmp/brew-prefix"
mkdir -p "$stubs"

cat > "$tmp/nvm.sh" <<STUB
nvm() {
  echo "nvm \$*" >> "$log"
  case "\$1" in
    install) : > "$tmp/node-installed" ;;
    which) [ -f "$tmp/node-installed" ] || return 1; echo "$stubs/node" ;;
  esac
}
STUB
cat > "$stubs/node" <<STUB
#!/bin/bash
echo "node \$*" >> "$log"
STUB
cat > "$tmp/brew" <<STUB
#!/bin/bash
echo "brew \$*" >> "$log"
case "\$1" in
  --prefix) echo "$brew_prefix" ;;
  install) mkdir -p "$brew_prefix/opt/nvm" && cp "$tmp/nvm.sh" "$brew_prefix/opt/nvm/nvm.sh" ;;
esac
STUB
for tool in curl op; do
  printf '#!/bin/bash\necho "%s $*" >> "%s"\n' "$tool" "$log" > "$stubs/$tool"
done
chmod 755 "$stubs/node" "$tmp/brew" "$stubs/curl" "$stubs/op"

fresh() {
  rm -rf "$tmp/home" "$brew_prefix" "$tmp/node-installed" "$stubs/brew"
  mkdir -p "$tmp/home"
  : > "$log"
}
with_nvm_dir() { mkdir -p "$tmp/home/.nvm" && cp "$tmp/nvm.sh" "$tmp/home/.nvm/nvm.sh"; }
with_brew() { cp "$tmp/brew" "$stubs/brew"; }
with_brew_nvm() { with_brew; mkdir -p "$brew_prefix/opt/nvm" && cp "$tmp/nvm.sh" "$brew_prefix/opt/nvm/nvm.sh"; }
launch() {
  env -i HOME="$tmp/home" PATH="$stubs:/usr/bin:/bin" "$@" > "$tmp/out" 2> "$tmp/err"
  echo $? > "$tmp/code"
}
code() { cat "$tmp/code"; }
logged() { grep -qxF "$1" "$log"; }
not_logged() { ! grep -q "$1" "$log"; }
home_files() { find "$tmp/home" -mindepth 1 | sort; }

fail=0
check() { if "$@"; then echo "ok   ${name}"; else echo "FAIL ${name}"; fail=1; fi; }

fresh
name="install --check with no nvm prints node: missing and changes nothing"
launch "$launcher" install --check
check sh -c 'test "$1" = 1 && grep -q "^node: missing" "$2" && test ! -s "$3" && test -z "$4"' _ "$(code)" "$tmp/out" "$log" "$(home_files)"

fresh; with_nvm_dir
name="install --check with nvm and no node installs nothing"
launch "$launcher" install --check
check sh -c 'test "$1" = 1 && grep -q "^node: missing" "$2" && ! grep -q "nvm install" "$3"' _ "$(code)" "$tmp/out" "$log"

fresh; with_nvm_dir
name="install with a stand-in nvm runs nvm install with the version in .nvmrc, the package install, then the TypeScript install"
launch "$launcher" install
check sh -c 'test "$1" = 0' _ "$(code)"
check logged "nvm install $version"
check logged "nvm exec $version $project/bin/install-packages"
check logged "node $project/src/cli.ts install"

fresh; with_nvm_dir; : > "$tmp/node-installed"
name="install --check with node passes the check to the TypeScript install"
launch "$launcher" install --check
check logged "node $project/src/cli.ts install --check"

fresh; with_brew_nvm
name="nvm is found in Homebrew's folder when \$NVM_DIR holds none"
launch "$launcher" install
check sh -c 'test "$1" = 0' _ "$(code)"
check logged "nvm install $version"
check not_logged "brew install"

fresh; with_brew
name="with no nvm and a stand-in brew: brew install nvm, its marker, then nvm install"
launch "$launcher" install
check sh -c 'test "$1" = 0' _ "$(code)"
check logged "brew install nvm"
check test -f "$tmp/home/.local/state/spec-run/nvm-installed-by-spec-run"
check test -d "$tmp/home/.nvm"
check logged "nvm install $version"

fresh; with_brew
printf '#!/bin/bash\necho "brew $*" >> "%s"\n[ "$1" = --prefix ] && echo "%s"\n[ "$1" = install ] && exit 1\nexit 0\n' "$log" "$brew_prefix" > "$stubs/brew"
name="a failing brew install nvm leaves no marker and stops before nvm and npm"
launch "$launcher" install
check sh -c 'test "$1" != 0 && grep -qx "brew install nvm" "$2" && test ! -e "$3" && ! grep -q "^nvm " "$2"' _ "$(code)" "$log" "$tmp/home/.local/state/spec-run/nvm-installed-by-spec-run"

fresh; with_brew
name="install inside an actor is refused before brew, nvm or npm ci"
launch env SPEC_RUN_ACTOR=developer "$launcher" install
check sh -c 'test "$1" = 1 && grep -q "refused inside an actor" "$2" && test ! -s "$3" && test -z "$4"' _ "$(code)" "$tmp/err" "$log" "$(home_files)"

fresh; with_nvm_dir; : > "$tmp/node-installed"
name="install --check inside an actor still reports"
launch env SPEC_RUN_ACTOR=developer "$launcher" install --check
check logged "node $project/src/cli.ts install --check"

fresh
name="with no nvm and no brew: one line names nvm's install page, and nothing runs"
launch "$launcher" install
check sh -c 'test "$1" = 1 && test "$(wc -l < "$2")" -eq 1 && grep -qF "https://github.com/nvm-sh/nvm#installing-and-updating" "$2" && ! grep -q curl "$3" && test -z "$4"' _ "$(code)" "$tmp/err" "$log" "$(home_files)"

fresh; with_brew
name="with XDG_STATE_HOME set to an absolute folder, the nvm marker goes under it"
launch env XDG_STATE_HOME="$tmp/home/state" "$launcher" install
check test -f "$tmp/home/state/spec-run/nvm-installed-by-spec-run"
check test ! -e "$tmp/home/.local/state/spec-run/nvm-installed-by-spec-run"

fresh; with_brew
name="with XDG_STATE_HOME set to a relative folder, the nvm marker stays under the home"
launch env XDG_STATE_HOME=state "$launcher" install
check test -f "$tmp/home/.local/state/spec-run/nvm-installed-by-spec-run"

fresh; with_brew; mkdir -p "$tmp/home/.local/state/spec-run"; : > "$tmp/home/.local/state/spec-run/nvm-installed-by-spec-run"
name="install --uninstall-nvm with the marker runs brew uninstall nvm and removes the marker"
launch "$launcher" install --uninstall-nvm
check sh -c 'test "$1" = 0' _ "$(code)"
check logged "brew uninstall nvm"
check test ! -e "$tmp/home/.local/state/spec-run/nvm-installed-by-spec-run"

fresh; with_brew
name="install --uninstall-nvm without the marker is refused, and brew does not run"
launch "$launcher" install --uninstall-nvm
check sh -c 'test "$1" = 1 && grep -q "not installed by spec-run" "$2" && ! grep -q "^brew" "$3"' _ "$(code)" "$tmp/err" "$log"

fresh; with_nvm_dir; : > "$tmp/node-installed"
name="install --help shows the help and installs nothing"
launch "$launcher" install --help
check logged "node $project/src/cli.ts install --help"
check not_logged "nvm install"

fresh; with_nvm_dir; : > "$tmp/node-installed"
name="the run path execs node with no op run"
launch "$launcher" status ZZ-1
check logged "node $project/src/cli.ts status ZZ-1"
check not_logged "^op "

fresh
name="the run path with no nvm names the install and runs nothing"
launch "$launcher" status ZZ-1
check sh -c 'test "$1" = 1 && grep -q "spec-run install" "$2" && test ! -s "$3"' _ "$(code)" "$tmp/err" "$log"

fresh; with_nvm_dir; : > "$tmp/node-installed"
name="start with no ID from the Herdr template takes the first word of the first line it reads"
printf '\n  ZZ-4 and more words\n' | launch env SPEC_RUN_HERDR_TEMPLATE=1 HC_TERMINAL_ID=t7 "$launcher" start
check logged "node $project/src/cli.ts start ZZ-4"

fresh; with_nvm_dir; : > "$tmp/node-installed"
name="start with no ID in a Herdr terminal the template did not start reads nothing"
printf 'ZZ-4\n' | launch env HC_TERMINAL_ID=t7 "$launcher" start
check logged "node $project/src/cli.ts start"

fresh; with_nvm_dir; : > "$tmp/node-installed"
name="start with no ID outside Herdr reads nothing"
printf 'ZZ-4\n' | launch "$launcher" start
check logged "node $project/src/cli.ts start"

[ "$fail" = 0 ] && echo "launcher: all checks passed" || { echo "launcher: FAILED"; exit 1; }
