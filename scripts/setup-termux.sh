#!/data/data/com.termux/files/usr/bin/bash
# One-time setup of the Jarvis hub on the Vivo, inside Termux (install Termux from F-Droid,
# not the Play Store). Run from the repo folder:  bash scripts/setup-termux.sh
set -e
cd "$(dirname "$0")/.."

echo "== Installing packages =="
pkg update -y
pkg install -y nodejs-lts git termux-api

echo "== Installing Jarvis dependencies =="
npm install --omit=dev

if [ ! -f .env ]; then
  cp .env.example .env
  read -r -p "Choose an admin password: " PW
  sed -i "s/^ADMIN_PASSWORD=.*/ADMIN_PASSWORD=${PW//\//\\/}/" .env
fi

echo "== Auto-start on boot (needs the Termux:Boot app, opened once) =="
mkdir -p ~/.termux/boot
cat > ~/.termux/boot/start-jarvis.sh <<EOF
#!/data/data/com.termux/files/usr/bin/bash
termux-wake-lock
cd "$(pwd)"
mkdir -p data
while true; do
  node apps/hub/src/server.js >> data/hub.log 2>&1
  sleep 5   # restart if it ever stops
done
EOF
chmod +x ~/.termux/boot/start-jarvis.sh

echo
echo "Done. Start now with:  bash ~/.termux/boot/start-jarvis.sh &"
echo "Then open Chrome on this phone at http://localhost:8787/admin/ , pair 'desk-vivo',"
echo "and open the pairing link. Claude: install Claude Code (see README) and run 'claude' once to log in."
