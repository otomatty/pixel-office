#!/usr/bin/env bash
set -euo pipefail

# Both peers use the same disposable TURN server. Relay addresses and peer
# traffic stay on its loopback interface. Only the TCP listener is published.
if [[ -n "${BASE_URL:-}" ]]; then
  echo 'Relay tests require a local ephemeral office. Unset BASE_URL.' >&2
  exit 1
fi
image=coturn/coturn@sha256:ccdbc51e6f072130b0fc9eebda21f8d026d0a25581746c52557e887818011a3f
password=$(node -p 'crypto.randomUUID()')
relay=$(docker run --detach --rm --cap-drop ALL --cap-add NET_BIND_SERVICE --security-opt no-new-privileges \
  --publish 127.0.0.1::3478/tcp "$image" \
  -n --log-file=stdout --no-tls --no-udp --no-tcp-relay --relay-threads=1 \
  --listening-ip=0.0.0.0 --relay-ip=127.0.0.1 --allow-loopback-peers \
  --denied-peer-ip=0.0.0.0-255.255.255.255 --allowed-peer-ip=127.0.0.1 \
  --realm=office.invalid --lt-cred-mech --user="tester:$password")
trap 'docker stop --time 2 "$relay" >/dev/null 2>&1 || true' EXIT
address=$(docker port "$relay" 3478/tcp)
[[ "$address" =~ ^127\.0\.0\.1:[0-9]+$ ]]
export MEDIA_TEST_ICE_SERVERS="[{\"urls\":\"turn:$address?transport=tcp\",\"username\":\"tester\",\"credential\":\"$password\"}]"
bun run e2e e2e/turn.spec.ts e2e/media.spec.ts --grep @relay
