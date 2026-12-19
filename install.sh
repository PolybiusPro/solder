#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Installs Solder for Fluxer on Linux. Give "uninstall" to remove it, or "status".
#   curl -fsSL https://github.com/PolybiusPro/solder/releases/latest/download/install.sh | bash

# All in one function called on the last line, so a download that is cut off runs nothing.
main() {
    set -euo pipefail

    if [ "$(id -u)" = 0 ]; then
        echo "Run this as yourself, not as root. It asks for root when it needs it." >&2
        return 1
    fi

    local arch
    case "$(uname -sm)" in
        "Linux x86_64") arch=x64 ;;
        "Linux aarch64" | "Linux arm64") arch=arm64 ;;
        *)
            echo "Solder's installer is for Linux on x86_64 or arm64. On Windows, use SolderInstaller.exe." >&2
            return 1
            ;;
    esac

    local from="${SOLDER_DOWNLOAD:-https://github.com/PolybiusPro/solder/releases/latest/download}"
    # In the home folder, as /tmp may not allow programs to run.
    installer="$(mktemp "$HOME/.solder-installer.XXXXXXXX")"
    trap 'rm -f "$installer"' EXIT

    echo "Downloading Solder's installer (about 50 MB)..."
    curl -fL --progress-bar "$from/solder-installer-linux-$arch.gz" | gzip -dc > "$installer"
    chmod 700 "$installer"
    # Not this script's input, which may be the script itself.
    "$installer" "$@" < /dev/null
}

main "$@"
