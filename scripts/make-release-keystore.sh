#!/usr/bin/env bash
# Creates the Presenter app's release signing key, for the "Release the Presenter app"
# GitHub workflow, and prints the four repository secrets it needs.
#
# Run it once, on your own computer, then keep release.keystore and its password somewhere
# safe and backed up (a password manager). Every future version must be signed with this
# same key: tablets refuse to update an app signed with a different one, and a lost key
# can't be recovered. Never commit the keystore.
#
#   scripts/make-release-keystore.sh [path/to/release.keystore]
#
# With the GitHub CLI (gh) installed and signed in, it can set the secrets for you.
set -euo pipefail
KEYSTORE=${1:-release.keystore}
ALIAS=presenter
if [[ -e "$KEYSTORE" ]]; then echo "$KEYSTORE already exists; not overwriting it." >&2; exit 1; fi
command -v keytool >/dev/null || { echo "keytool not found: install a JDK (17 or later)." >&2; exit 1; }

PASS=$(head -c 24 /dev/urandom | base64 | tr -d '/+=')
keytool -genkeypair -keystore "$KEYSTORE" -storetype PKCS12 -alias "$ALIAS" \
  -keyalg RSA -keysize 4096 -validity 10000 -storepass "$PASS" -keypass "$PASS" \
  -dname "CN=TAK Training Presenter" 2>/dev/null
chmod 600 "$KEYSTORE"
B64=$(base64 < "$KEYSTORE" | tr -d '\n')

echo "Created $KEYSTORE (alias $ALIAS). Its password: $PASS"
echo "Save the keystore and the password somewhere safe now."
echo

if command -v gh >/dev/null && gh auth status >/dev/null 2>&1; then
  read -r -p "Set the four secrets on this repository with gh? [y/N] " yes
  if [[ $yes == [yY]* ]]; then
    printf '%s' "$B64" | gh secret set ANDROID_KEYSTORE_BASE64
    printf '%s' "$PASS" | gh secret set ANDROID_KEYSTORE_PASSWORD
    printf '%s' "$ALIAS" | gh secret set ANDROID_KEY_ALIAS
    printf '%s' "$PASS" | gh secret set ANDROID_KEY_PASSWORD
    echo "Done."
    exit 0
  fi
fi

echo "Add these under the repository's Settings → Secrets and variables → Actions → New repository secret:"
echo
echo "ANDROID_KEYSTORE_PASSWORD = $PASS"
echo "ANDROID_KEY_ALIAS         = $ALIAS"
echo "ANDROID_KEY_PASSWORD      = $PASS"
echo "ANDROID_KEYSTORE_BASE64   = (the next line, all of it)"
echo "$B64"
