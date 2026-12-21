#!/bin/sh
# Builds the extensions.gnome.org zip: the extension with ego/updates.js in place of updates.js, so the zip holds no
# code that downloads or installs code. Usage: scripts/build-ego.sh [output-folder]
set -eu

root=$(git rev-parse --show-toplevel)
output_folder=${1:-$root/dist/ego}
zip_name=notch-island@ravanayogan.github.io.shell-extension.zip
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT

mkdir -p "$output_folder"
output_folder=$(cd "$output_folder" && pwd)

cd "$root"
for file in $(git ls-files '*.js' ':(exclude)ego'); do
    cp "$file" "$staging/$file"
done
cp metadata.json stylesheet.css LICENSE "$staging/"
cp -r icons "$staging/icons"
cp ego/updates.js "$staging/updates.js"

if grep -rEl 'gnome-extensions|releases/download|api\.github\.com' "$staging"; then
    echo "error: the files above still hold update or install code" >&2
    exit 1
fi

rm -f "$output_folder/$zip_name"
(cd "$staging" && zip -q -r "$output_folder/$zip_name" .)
unzip -l "$output_folder/$zip_name"
