#!/bin/sh
# Build rules-hub from this checkout and install it for the current user (Linux, macOS), without
# administrator rights.
#
#   scripts/build-install.sh [--build-only] [-- INSTALL_ARGS...]
#
# The same steps as scripts/build-install.ps1: the interface, the program, then
# `rules-hub install` of the program built here. Nothing is downloaded but the packages of the lock
# files (and the pinned pnpm through npx when there is no pnpm).
#
#   --build-only   build target/release/rules-hub and stop (no install)
#   -- ARGS        more arguments for `rules-hub install` (--shortcut; --autostart only if you want it)
#
# scripts/uninstall.sh takes the installation away again.

set -eu

# The pnpm of ci.yml and rolling.yml, as in build-install.ps1.
PNPM_VERSION="11.28.2"
BUILD_ONLY=0

say() { printf '%s\n' "$*"; }
fail() {
    printf 'build-install.sh: %s\n' "$*" >&2
    exit 1
}

usage() {
    sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'
}

# step LABEL COMMAND...: say what runs, stop with its name when it fails
step() {
    label="$1"
    shift
    say "==> $label"
    "$@" || fail "$label failed (exit code $?)"
}

while [ $# -gt 0 ]; do
    case "$1" in
        --build-only)
            BUILD_ONLY=1
            shift
            ;;
        --help | -h)
            usage
            exit 0
            ;;
        --)
            shift
            break
            ;;
        *)
            fail "unknown option: $1 (try --help)"
            ;;
    esac
done
# What is left in "$@" goes to `rules-hub install`.

if [ "$BUILD_ONLY" -eq 0 ] && [ "$(id -u)" = "0" ]; then
    fail "do not run this as root: it installs for one user (--build-only builds)"
fi

command -v cargo >/dev/null 2>&1 || fail "cargo is not on PATH"
if command -v pnpm >/dev/null 2>&1; then
    pnpm_run() { pnpm "$@"; }
elif command -v npx >/dev/null 2>&1; then
    # The pinned one through npx: nothing is installed globally.
    pnpm_run() { npx --yes "pnpm@$PNPM_VERSION" "$@"; }
else
    fail "neither pnpm nor npm (npx) is on PATH"
fi

cd "$(dirname "$0")/.."
root="$(pwd)"
target="${CARGO_TARGET_DIR:-target}"
case "$target" in /*) ;; *) target="$root/$target" ;; esac

# The interface is part of the binary: it is built first, then the program.
step "ui: pnpm install" pnpm_run --dir ui install --frozen-lockfile
step "ui: pnpm build" pnpm_run --dir ui build
# Without this cargo keeps the interface it embedded last time.
touch crates/rules-hub/src/ui.rs

step "cargo build --release --locked -p rules-hub" cargo build --release --locked -p rules-hub

exe="$target/release/rules-hub"
version="$("$exe" --version)" || fail "the program built does not run"
say "built $version ($exe)"
[ "$BUILD_ONLY" -eq 0 ] || exit 0

# `install` copies the program to its fixed place (rules-desktop/bin in the data folder of the user).
step "rules-hub install${*:+ $*}" "$exe" install "$@"
say "installed $version"
