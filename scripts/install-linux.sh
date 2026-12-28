#!/bin/sh
# Installs the optimised build for the current user, without sudo: the app, its
# icon, an entry in the applications menu and a shortcut on the desktop.
# Run it again after a new build to update.
set -eu
cd "$(dirname "$0")/.."

app=target/release/d_ide
[ -x "$app" ] || { echo "Build it first: npm run tauri build -- --no-bundle" >&2; exit 1; }

data=${XDG_DATA_HOME:-$HOME/.local/share}
bin=$HOME/.local/bin/d_ide
install -Dm755 "$app" "$bin"
for size in 32x32 128x128; do
  install -Dm644 "src-tauri/icons/$size.png" "$data/icons/hicolor/$size/apps/d_ide.png"
done
install -Dm644 "src-tauri/icons/128x128@2x.png" "$data/icons/hicolor/256x256/apps/d_ide.png"

# The file name has to match the window's app id, or the window gets no icon.
entry=$data/applications/d_ide.desktop
mkdir -p "$data/applications"
cat > "$entry" <<END
[Desktop Entry]
Type=Application
Name=d_ide
Comment=A light IDE around coding agents
Exec="$bin"
Icon=d_ide
Terminal=false
Categories=Development;IDE;
StartupWMClass=d_ide
END
echo "Installed $bin"

desktop=$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")
if [ -d "$desktop" ] && [ "$desktop" != "$HOME" ]; then
  # Executable, because desktops ask before opening one that is not.
  install -m755 "$entry" "$desktop/d_ide.desktop"
  echo "Added a shortcut to $desktop"
fi

if command -v update-desktop-database >/dev/null; then update-desktop-database -q "$data/applications" || true; fi
if command -v kbuildsycoca6 >/dev/null; then kbuildsycoca6 >/dev/null 2>&1 || true; fi
