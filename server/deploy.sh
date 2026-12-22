#!/usr/bin/env bash
# Ships the voice server to the Oracle VM (quran-voice): the server, and the app's own worker files it
# runs (mu-worker.js, ctc.js, fbank.js), then restarts it. The model is fetched there once from
# quran-models (the 8-bit weights next to the stream graph).
#   bash server/deploy.sh            (from the repository's root)
set -euo pipefail
HOST=${HOST:-ubuntu@129.159.129.114}
KEY=${KEY:-$HOME/.ssh/quran-voice}
NAME=${NAME:-129-159-129-114.nip.io,129-159-129-114.sslip.io} # (nip.io first: some providers, Bezeq among them, block sslip.io)
cd "$(dirname "$0")/.."
SSH="ssh -i $KEY -o ConnectTimeout=15 $HOST"
$SSH 'mkdir -p ~/voice/app'
scp -i "$KEY" -q server/server.mjs server/prelude.mjs server/package.json "$HOST:voice/"
scp -i "$KEY" -q mu-worker.js ctc.js fbank.js "$HOST:voice/app/"
$SSH NAME="$NAME" bash -s <<'EOF'
set -euo pipefail
cd ~/voice
[ -d node_modules/ws ] && [ -d node_modules/onnxruntime-node ] || npm i --omit=dev --no-audit --no-fund >/dev/null
M=https://mahmoodana1.github.io/quran-models/muaalem
mkdir -p models/muaalem/stream
for f in manifest.json phoneme_vocab.json stream/s8.onnx; do curl -fsSL "$M/$f" -o "models/muaalem/$f"; done
if [ ! -s models/muaalem/stream/q8.onnx ] || [ "$(sha256sum models/muaalem/stream/q8.onnx | cut -c1-12)" != 5c1c37bdd4b2 ]; then
  curl -fsSL "$M/q8/part0.bin" -o /tmp/p0 && curl -fsSL "$M/q8/part1.bin" -o /tmp/p1
  cat /tmp/p0 /tmp/p1 > models/muaalem/stream/q8.onnx && rm /tmp/p0 /tmp/p1
fi
sudo tee /etc/systemd/system/quran-voice.service >/dev/null <<UNIT
[Unit]
Description=Quran recitation (Muaalem) server
After=network-online.target
[Service]
User=ubuntu
WorkingDirectory=/home/ubuntu/voice
ExecStart=/usr/bin/node --max-old-space-size=2048 server.mjs
Restart=always
RestartSec=2
Environment=NODE_ENV=production
[Install]
WantedBy=multi-user.target
UNIT
sudo tee /etc/caddy/Caddyfile >/dev/null <<CADDY
${NAME//,/, } {
  encode zstd gzip
  reverse_proxy 127.0.0.1:8790
}
# other sites on this VM (the taskvim hub) keep their own files here
import /etc/caddy/conf.d/*.caddy
CADDY
sudo mkdir -p /etc/caddy/conf.d
sudo systemctl daemon-reload
sudo systemctl enable -q quran-voice caddy
sudo systemctl restart quran-voice
sudo systemctl reload caddy || sudo systemctl restart caddy
sleep 6
systemctl is-active quran-voice
curl -s localhost:8790/health; echo
EOF
