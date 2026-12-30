#!/bin/bash
# Tries the scripts of the team server (aws/team-launch.sh, aws/sales-suite.sh, compose.team.yaml) with the program itself on a
# fresh Ubuntu 24.04, started as root. Never run it on a computer you use: it installs Docker and changes the machine.
#   team.sh prepare | launch | stranger | address | move | backups | updates | restarted | renewal | daily | rest        one after the other
# machine.sh beside this makes such a machine in a container and runs everything. What is tried is the last commit.
# Nothing here asks AWS or Let's Encrypt: a small server answers in place of AWS's own, and Pebble, the test server of the
# people who make Let's Encrypt, answers under its name.
set -uo pipefail

SRC=$(cd "$(dirname "$0")/../.." && pwd)
WORK=/srv/try
ADDRESS=203.0.113.10
OTHER=203.0.113.11
FOLDER=/opt/sales-suite
export HOME=/root REPO_URL=file://$WORK/program.git GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com
BAD=0
ok() { echo "  ok    $1"; }
bad() { echo "  FAULT $1"; BAD=$((BAD + 1)); }
# is "<what>" <command...>, isnt the same for a command that must fail
is() { local what=$1; shift; if "$@" > /tmp/said 2>&1; then ok "$what"; else bad "$what"; sed 's/^/        /' /tmp/said | tail -n 25; fi; }
isnt() { local what=$1; shift; if "$@" > /tmp/said 2>&1; then bad "$what"; sed 's/^/        /' /tmp/said | tail -n 25; else ok "$what"; fi; }
same() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1: \"$2\" is not \"$3\""; fi; }
# What the last command of "is" or "isnt" wrote. says "<what>" <pattern>
said() { grep -q "$@" /tmp/said; }
says() { if said "$2"; then ok "$1"; else bad "$1"; sed 's/^/        /' /tmp/said | tail -n 25; fi; }
page() { curl -fsS -m 20 "https://$(address)$1" "${@:2}"; }
address() { sed -n 's/^SITE=//p' /etc/sales-suite/settings; }
serial() { echo | openssl s_client -connect 127.0.0.1:443 -servername "$(address)" 2> /dev/null | openssl x509 -noout "${@:--serial}" 2> /dev/null; }
# people <what> <address> ...: people.mjs beside this, on the machine itself. NET=container:office: at the computer of the office.
people() {
  if docker run --rm --network "${NET:-host}" --user 0 -v "$WORK/people:/people" -e NODE_EXTRA_CA_CERTS=/people/pebble.crt "$(docker inspect -f '{{.Image}}' sales-suite)" node /people/people.mjs "$@"; then return 0; fi
  BAD=$((BAD + 1)); return 1
}
site() { echo "https://$(address)"; }
version() { page /api/health | sed 's/.*"version":"\([^"]*\)".*/\1/'; }
# truth <container of the database> <data folder>: how many records of each kind there are, a sum of all of them, the people with
# their passwords and authenticators, and a sum of every file.
truth() {
  docker exec -i "$1" psql -U sales -d sales -v ON_ERROR_STOP=1 -qAtX << 'END'
SELECT format('SELECT %L, count(*), md5(string_agg(to_jsonb(t)::text, ''|'' ORDER BY to_jsonb(t)::text COLLATE "C")) FROM %I t', relname, relname)
FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relkind = 'r' AND relname LIKE 'o\_%' ORDER BY relname \gexec
SELECT concat_ws('|', user_id, login_name, role_id, manager_id, apps, state, md5(password_hash), md5(otp_secret), md5(recovery_hashes::text)) FROM team_people ORDER BY user_id;
END
  (cd "$2/files" 2> /dev/null && find . -type f -exec sha256sum {} + | sort)
}
all() { truth "$(docker ps -q --filter label=com.docker.compose.project=sales-suite --filter label=com.docker.compose.service=database)" /var/lib/sales-suite/data; }
# unchanged "<what>" <file with the truth of before>
unchanged() {
  all > /tmp/now
  if [ "$(wc -l < "$2")" -gt 20 ] && cmp -s "$2" /tmp/now; then ok "$1"; else bad "$1"; diff "$2" /tmp/now | cut -c 1-200 | head -n 20; fi
}

# program <version> [fault]: what "GitHub" has from now on. It is the last commit with that version.
#   unbuildable: can't be built      ends: changes the records and deletes the files, and then ends each time      hangs: never answers
program() {
  rm -rf "$WORK/tree"; mkdir -p "$WORK/tree"
  git -C "$SRC" archive HEAD | tar -x -C "$WORK/tree" || return 1
  cd "$WORK/tree" || return 1
  sed -i "0,/\"version\": \"[^\"]*\"/s//\"version\": \"$1\"/" package.json
  # So that two versions that differ in these alone are built in no time.
  printf 'Dockerfile\n.dockerignore\n' >> .dockerignore
  case ${2:-} in
    unbuildable) sed -i '0,/^RUN /s//RUN false \&\& /' Dockerfile;;
    ends|hangs)
      cat > apps/sales/src/server/migrations/0099_wrong.sql << 'END'
UPDATE o_lead SET lastname = 'damaged';
UPDATE team_people SET password_hash = NULL;
END
      cat >> Dockerfile << 'END'
COPY --chown=node:node <<'SH' /app/wrong.sh
PORT=4999 node server/server.mjs & server=$!
until node -e "fetch('http://127.0.0.1:4999/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"; do sleep 1; done
kill $server; wait $server
rm -rf /data/files
echo 'This version damaged everything'
exit 1
SH
CMD ["sh", "/app/wrong.sh"]
END
      if [ "$2" = hangs ]; then echo 'CMD ["sleep", "infinity"]' >> Dockerfile; fi;;
  esac
  [ -d "$WORK/program.git" ] || git init --quiet --bare --initial-branch main "$WORK/program.git"
  git init --quiet --initial-branch main && git add -A && git commit --quiet -m "Version $1 ${2:-}" && git push --quiet --force "$WORK/program.git" main
  cd / || return 1
}

# The program's Caddy, which trusts the certificate that the stand-in for Let's Encrypt shows.
trusting_caddy() { docker build --quiet --pull -t caddy:2-alpine - < <(tar -C "$WORK/acme" -c Dockerfile ca.crt) > /dev/null; }
trust_pebble() {
  for _ in $(seq 30); do curl -fsSk -m 5 https://127.0.0.1:15000/roots/0 -o /usr/local/share/ca-certificates/pebble.crt && break; sleep 1; done
  update-ca-certificates --fresh > /dev/null 2>&1
  mkdir -p "$WORK/people"; cp /usr/local/share/ca-certificates/pebble.crt "$SRC/aws/test/people.mjs" "$SRC/docs/API.md" "$WORK/people/"
}
pebble_config() { # <seconds a short certificate counts>
  cat > "$WORK/acme/pebble.json" << END
{ "pebble": { "listenAddress": "0.0.0.0:14000", "managementListenAddress": "0.0.0.0:15000", "certificate": "test/certs/localhost/cert.pem", "privateKey": "test/certs/localhost/key.pem",
  "httpPort": 80, "tlsPort": 443, "domainBlocklist": ["refused.example.com"], "retryAfter": { "authz": 1, "order": 1 },
  "profiles": { "classic": { "description": "90 days", "validityPeriod": 7776000 }, "shortlived": { "description": "Short", "validityPeriod": $1 } } } }
END
}

prepare() {
  apt-get -y -qq update > /dev/null && apt-get -y -qq install git ca-certificates curl openssl python3 tzdata > /dev/null
  mkdir -p "$WORK/acme"; chmod 755 /srv "$WORK"
  git config --system --add safe.directory '*'
  find /etc/ssh -type f -exec sha256sum {} + | sort > "$WORK/ssh-before"
  # What this machine opens to others by itself.
  ss -Hltn | awk '{ print $4 }' | grep -Ev '^(127\.|\[::1\])' | sed 's/.*://' | sort -un > "$WORK/ports-before"
  program 1.0.0
  # In place of AWS's own answers inside a server. It wants the token, as AWS does for Ubuntu 24.
  echo "$ADDRESS" > "$WORK/address"
  cat > "$WORK/metadata.py" << 'END'
from http.server import BaseHTTPRequestHandler, HTTPServer
class Answer(BaseHTTPRequestHandler):
    def say(self, status, text):
        self.send_response(status); self.end_headers(); self.wfile.write(text.encode())
    def do_PUT(self): self.say(200, 'made-up-token') if self.path == '/latest/api/token' and self.headers.get('X-aws-ec2-metadata-token-ttl-seconds') else self.say(400, '')
    def do_GET(self): self.say(200, open('/srv/try/address').read().strip()) if self.path == '/latest/meta-data/public-ipv4' and self.headers.get('X-aws-ec2-metadata-token') == 'made-up-token' else self.say(401, '')
    def log_message(self, *a): pass
HTTPServer(('169.254.169.254', 80), Answer).serve_forever()
END
  cat > /etc/systemd/system/try-metadata.service << END
[Service]
# A network of its own, as at AWS: on this machine itself it would keep port 80 from Caddy.
ExecStartPre=-/usr/sbin/ip netns add aws
ExecStartPre=-/usr/sbin/ip link add aws0 type veth peer name aws1 netns aws
ExecStartPre=-/usr/sbin/ip address add 169.254.169.253/30 dev aws0
ExecStartPre=/usr/sbin/ip link set aws0 up
ExecStartPre=-/usr/sbin/ip -n aws address add 169.254.169.254/30 dev aws1
ExecStartPre=/usr/sbin/ip -n aws link set aws1 up
ExecStartPre=/usr/sbin/ip -n aws route replace default via 169.254.169.253
# GitHub's own machines have a way to this address already.
ExecStartPre=/usr/sbin/ip route replace 169.254.169.254/32 dev aws0
ExecStartPre=-/usr/sbin/ip address add $OTHER/32 dev lo
ExecStartPre=-/bin/sh -c 'ip -4 address | grep -q $ADDRESS || ip address add $ADDRESS/32 dev lo'
ExecStart=/usr/sbin/ip netns exec aws /usr/bin/python3 $WORK/metadata.py
[Install]
WantedBy=multi-user.target
END
  systemctl daemon-reload; systemctl enable --quiet --now try-metadata
  echo "$ADDRESS crm.example.com refused.example.com
198.51.100.7 elsewhere.example.com" >> /etc/hosts

  # Docker comes from the script itself, so that the stand-ins can stand before the program asks for its certificate.
  ONLY_MACHINE=1 sh "$WORK/tree/aws/launch.sh" || exit 1
  cd "$WORK/acme" || exit 1
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 30 -subj '/CN=Stand-in' -keyout ca.key -out ca.crt 2> /dev/null
  printf 'subjectAltName=DNS:acme-v02.api.letsencrypt.org,DNS:acme-staging-v02.api.letsencrypt.org\n' > names
  openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj '/CN=acme' -keyout front.key 2> /dev/null | openssl x509 -req -days 30 -CA ca.crt -CAkey ca.key -extfile names -out front.crt 2> /dev/null
  chmod 644 ./*.key
  printf 'FROM caddy:2-alpine\nCOPY ca.crt /tmp/ca.crt\nRUN cat /tmp/ca.crt >> /etc/ssl/certs/ca-certificates.crt\n' > Dockerfile
  cat > Caddyfile << 'END'
{
  auto_https off
}
https://acme-v02.api.letsencrypt.org, https://acme-staging-v02.api.letsencrypt.org {
  tls /acme/front.crt /acme/front.key
  rewrite /directory /dir
  reverse_proxy https://pebble:14000 {
    header_up Host {host}
    transport http {
      tls_insecure_skip_verify
    }
  }
}
END
  pebble_config 576000
  docker network create --label com.docker.compose.project=sales-suite --label com.docker.compose.network=outside sales-suite_outside > /dev/null
  docker run -d --restart always --name names --network sales-suite_outside ghcr.io/letsencrypt/pebble-challtestsrv -defaultIPv4 "$ADDRESS" -defaultIPv6 '' -http01 '' -https01 '' -tlsalpn01 '' -doh '' > /dev/null
  docker run -d --restart always --name pebble --network sales-suite_outside -p 127.0.0.1:15000:15000 -e PEBBLE_VA_NOSLEEP=1 -v "$WORK/acme/pebble.json:/pebble.json:ro" ghcr.io/letsencrypt/pebble -config /pebble.json -dnsserver names:8053 > /dev/null
  docker run -d --restart always --name acme --network sales-suite_outside --network-alias acme-v02.api.letsencrypt.org --network-alias acme-staging-v02.api.letsencrypt.org -v "$WORK/acme:/acme:ro" caddy:2-alpine caddy run --config /acme/Caddyfile > /dev/null
  trusting_caddy
  trust_pebble
  is "Let's Encrypt's stand-in answers" docker run --rm --network sales-suite_outside caddy:2-alpine wget -qO- https://acme-v02.api.letsencrypt.org/directory
}

launch() {
  # As Lightsail starts it: plain sh, no HOME.
  env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin REPO_URL="$REPO_URL" TIME_ZONE=America/Denver NO_SWAP="${NO_SWAP:-}" sh "$WORK/tree/aws/team-launch.sh" 2>&1 | tee /tmp/launched | sed 's/^/        /'
  same "the launch script ends well" "${PIPESTATUS[0]}" 0
  is "it says READY" grep -q "READY: https://$ADDRESS" /tmp/launched
  local before; before=$(docker ps --format '{{.ID}} {{.CreatedAt}}' | sort)
  is "a second start ends well" sh "$FOLDER/aws/team-launch.sh"
  same "and leaves everything running" "$(docker ps --format '{{.ID}} {{.CreatedAt}}' | sort)" "$before"

  is "HTTPS with a certificate that this machine trusts" page /api/health
  is "the certificate names the address" bash -c "echo | openssl s_client -connect $ADDRESS:443 2> /dev/null | openssl x509 -noout -ext subjectAltName | grep -q 'IP Address:$ADDRESS'"
  isnt "it counts for less than 7 days" bash -c "echo | openssl s_client -connect $ADDRESS:443 2> /dev/null | openssl x509 -noout -checkend 604800"
  same "HTTP leads to HTTPS" "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "http://$ADDRESS/x?y=1")" "302 https://$ADDRESS/x?y=1"
  isnt "TLS 1.1 is refused" curl -sk --tls-max 1.1 --ciphers DEFAULT@SECLEVEL=0 "https://$ADDRESS/"
  curl -skI "https://$ADDRESS/" > /tmp/said; if said -i strict-transport && ! said -i 'server: caddy'; then ok "the answer says HTTPS for good, and not what serves it"; else bad "headers"; cat /tmp/said; fi
  docker stop sales-suite > /dev/null
  same "while the program is away, a page says so" "$(curl -sk -o /dev/null -w '%{http_code}' "https://$ADDRESS/api/x?token=VERYSECRET") $(curl -sk "https://$ADDRESS/" | grep -c 'Sales Suite is starting')" "503 1"
  same "and Caddy writes no request down" "$(docker compose -p sales-suite logs caddy 2>&1 | grep -c VERYSECRET)" 0
  docker start sales-suite > /dev/null
  is "the program is back" bash -c 'for _ in $(seq 60); do curl -fsk https://'$ADDRESS'/api/health && exit 0; sleep 1; done; exit 1'
  same "the program can't be stopped from outside" "$(curl -sk -o /dev/null -w '%{http_code}' -X POST "https://$ADDRESS/api/shutdown")" 404

  same "Docker opens only 80 and 443 to others" "$(ss -Hltnp | grep docker-proxy | awk '{ print $4 }' | grep -v '^127\.' | sed 's/.*://' | sort -un | tr '\n' ' ')" "80 443 "
  same "and nothing by UDP" "$(docker ps --format '{{.Ports}}' | grep -c -- '->[0-9]*/udp')" 0
  docker network create other > /dev/null 2>&1
  for port in 4620 5432 2019; do isnt "port $port doesn't answer to another container" docker run --rm --network other caddy:2-alpine nc -z -w 3 "$ADDRESS" "$port"; done
  is "port 443 does" docker run --rm --network other caddy:2-alpine nc -z -w 3 "$ADDRESS" 443
  isnt "the program can't call out" docker exec sales-suite node -e "fetch('https://example.com', { signal: AbortSignal.timeout(5000) }).then(() => process.exit(0), () => process.exit(1))"
  isnt "nor ask AWS's own server" docker exec sales-suite node -e "fetch('http://169.254.169.254/', { signal: AbortSignal.timeout(5000) }).then(() => process.exit(0), () => process.exit(1))"
  same "nothing of SSH was changed" "$(find /etc/ssh -type f -exec sha256sum {} + | sort | sha256sum)" "$(sha256sum < "$WORK/ssh-before")"
  same "the settings are for root alone" "$(stat -c '%a %U' /etc/sales-suite /etc/sales-suite/settings | tr '\n' ' ')" "700 root 600 root "
  same "the server's own clock and the program go by the chosen zone" "$(sed -n 's/^TZ=//p' /etc/sales-suite/settings) $(cat /etc/timezone) $(date +%Z) $(docker exec sales-suite node -p 'Intl.DateTimeFormat().resolvedOptions().timeZone')" "America/Denver America/Denver $(TZ=America/Denver date +%Z) America/Denver"
  same "what restarts the server at night" "$(apt-config dump | sed -n 's/^Unattended-Upgrade::Automatic-Reboot[^ ]* //p' | tr '\n' ' ')" '"true"; "04:30"; '

  isnt "the way for one person is refused here" sh "$FOLDER/aws/launch.sh"
  is "status finds nothing wrong" sales-suite status
  sed 's/^/        /' /tmp/said
  says "and says that nobody is the admin" 'NOBODY IS THE ADMIN YET'
  people stranger "$(site)" /people/API.md claim
  claim_as casey
  people zone "$(site)" America/Denver casey
  isnt "then there is no code any more" sales-suite claim-code
  sed 's/^/        /' /tmp/said
  says "and it says so" "has an admin already.*$(site)"
  isnt "also to somebody who asks the program itself" docker exec sales-suite node server/server.mjs claim-code
  people stranger "$(site)" /people/API.md sign-in
}
# A computer of its own on the wire, as somebody on the internet: which ports answer it, what it is shown, and whether its true address
# is known to the program. machine.sh has a second container for this ("outside").
stranger() {
  local login=casey at=203.0.113.20 pid; if [ -e "$WORK/office.truth" ]; then login=dana; fi
  docker run -d --name stranger --network none --user 0 -v "$WORK/people:/people" -e NODE_EXTRA_CA_CERTS=/people/pebble.crt "$(docker inspect -f '{{.Image}}' sales-suite)" sleep infinity > /dev/null || { bad "the stranger doesn't start"; return; }
  pid=$(docker inspect -f '{{.State.Pid}}' stranger)
  { ip link add try-wire type veth peer name eth0 netns "$pid" && ip address add 203.0.113.1/24 dev try-wire && ip link set try-wire up &&
    nsenter -t "$pid" -n ip address add "$at/24" dev eth0 && nsenter -t "$pid" -n ip link set eth0 up && nsenter -t "$pid" -n ip route add default via 203.0.113.1; } || bad "the wire to the stranger"
  local words
  for words in "ports $ADDRESS $(sort -un "$WORK/ports-before" - <<< $'80\n443' | tr '\n' ' ')" "stranger $(site) /people/API.md sign-in" "visitor $(site) $at $login"; do
    # shellcheck disable=SC2086 # these are several words
    docker exec stranger node /people/people.mjs $words || BAD=$((BAD + 1))
  done
  docker rm -f stranger > /dev/null
  ip link delete try-wire 2> /dev/null
}
# claim_as <sign-in name>: with the code that the command shows, over HTTPS.
claim_as() {
  is "claim-code" sales-suite claim-code
  sed 's/^/        /' /tmp/said
  says "it shows the address" "$(site)"
  people first "$(site)" "$(sed -n 's/^Type this code there: *//p' /tmp/said)" "$1"
}

address_changes() {
  local first; first=$(serial)
  isnt "a name that leads nowhere is refused" sales-suite address nowhere.example.com
  isnt "a name that leads to another server is refused" sales-suite address elsewhere.example.com
  isnt "so is something that is no name" sales-suite address 'crm_example;com'
  isnt "and another server's number" sales-suite address 198.51.100.7
  same "nothing changed" "$(serial) $(address)" "$first $ADDRESS"
  isnt "a name that gets no certificate" sales-suite address refused.example.com
  says "keeps the old address" "The old address stays: https://$ADDRESS"
  is "which still works" page /api/health
  is "a name of one's own" sales-suite address https://CRM.example.com/
  is "works" curl -fsS https://crm.example.com/api/health
  people in https://crm.example.com casey
  is "with a certificate of the long kind" bash -c "echo | openssl s_client -connect 127.0.0.1:443 -servername crm.example.com 2> /dev/null | openssl x509 -noout -checkend 7000000"
  same "the number leads to the name" "$(curl -s -o /dev/null -w '%{redirect_url}' "http://$ADDRESS/")" "https://crm.example.com/"
  echo "$OTHER" > "$WORK/address"
  is "another number doesn't matter with a name" sales-suite check
  same "still the name" "$(address)" crm.example.com
  is "back to the number" sales-suite address auto
  same "it is the new one" "$(address)" "$OTHER"
  is "and works" page /api/health
  # The static IP comes after the first start.
  echo "$ADDRESS" > "$WORK/address"
  is "the server goes along with a new number by itself" bash -c 'for _ in $(seq 100); do grep -qx "SITE='$ADDRESS'" /etc/sales-suite/settings && exit 0; sleep 4; done; exit 1'
  is "and works there" bash -c 'for _ in $(seq 30); do curl -fsS https://'$ADDRESS'/api/health && exit 0; sleep 4; done; exit 1'
  people in "$(site)" casey
}

# A computer in an office with the same program, as the installed one runs it. OFFICE is where it is opened there.
OFFICE=http://127.0.0.1:4620
OFFICE_ENV=(-e DATABASE_URL=postgres://sales:made-up@office-database:5432/sales -e DESKTOP_TOKEN=made-up-token-of-the-desktop -e DATA_FOLDER=/data -e TZ=America/Denver)
office() {
  docker run -d --name office --hostname FRONT-DESK --network office "${OFFICE_ENV[@]}" -v office-data:/data -v office-backups:/backups "$(docker inspect -f '{{.Image}}' sales-suite)" > /dev/null
  is "the computer in the office runs" bash -c 'for _ in $(seq 90); do [ "$(docker inspect -f "{{.State.Health.Status}}" office)" = healthy ] && exit 0; sleep 2; done; docker logs --tail 20 office; exit 1'
}
at_office() { NET=container:office people "$@"; }
office_truth() { truth office-database /var/lib/docker/volumes/office-data/_data; }
# to_server <name>: the way of the guide, "Back up…" there and "sudo sales-suite restore move.zip" here.
to_server() {
  is "a backup in the office" docker exec office node server/server.mjs backup "/backups/$1.zip"
  office_truth > "$WORK/$1.truth"
  docker cp -q "office:/backups/$1.zip" /root/move.zip
  is "it is restored on the server" bash -c 'cd /root && echo YES | sales-suite restore move.zip'
  sed 's/^/        /' /tmp/said
  says "and it says what to do with the file" 'sudo rm "/root/move.zip"'
  unchanged "every record, every file and everybody is there" "$WORK/$1.truth"
}

move() {
  docker network create office > /dev/null
  docker run -d --name office-database --network office -e POSTGRES_USER=sales -e POSTGRES_DB=sales -e POSTGRES_PASSWORD=made-up -e POSTGRES_INITDB_ARGS='--encoding=UTF8 --locale=C --lc-ctype=C.UTF-8' postgres:16 > /dev/null
  is "the database of the office" bash -c 'for _ in $(seq 60); do docker exec office-database pg_isready -h 127.0.0.1 -U sales && exit 0; sleep 1; done; exit 1'
  office

  echo "        one person alone moves to the server"
  at_office alone "$OFFICE"
  to_server alone
  says "it says that there is no admin yet" 'sudo sales-suite claim-code'
  people leave "$(site)"
  people old "$(site)"
  claim_as dana
  people owner "$(site)" dana
  people leave "$(site)"

  echo "        an office team moves to the server"
  at_office office "$OFFICE"
  to_server office
  says "it says that everybody signs in again" 'Everybody signs in again'
  isnt "there is no code, for the admin came along" sales-suite claim-code
  at_office leave "$OFFICE"
  people old "$(site)"
  people everybody "$(site)" server
  is "the program's own port answers Caddy" docker run --rm --network sales-suite_inside caddy:2-alpine nc -z -w 3 sales-suite 4620
  isnt "the door for an office is shut here" docker run --rm --network sales-suite_inside caddy:2-alpine nc -z -w 3 sales-suite 4621

  echo "        the only admin lost password and phone"
  script -qec 'sales-suite reset-admin' /dev/null < /dev/null | tr -d '\r' > /tmp/said
  sed 's/^/        /' /tmp/said
  people reset "$(site)" dana "$(grep -o 'https://[^ ]*#[A-Za-z0-9_-]*' /tmp/said)"
  isnt "a name that is nobody's" sales-suite reset-admin nobody
  sales-suite log 2>&1 | grep -o '#[A-Za-z0-9_-]\{40,\}' > /tmp/said; same "no invitation is in the log" "$(wc -l < /tmp/said)" 0

  echo "        and back to a computer in an office"
  people make "$(site)" "Made on the server"
  is "a backup on the server" sales-suite backup
  all > "$WORK/back.truth"
  docker volume create office-in > /dev/null
  install -m 600 -o 1000 -g 1000 /var/backups/sales-suite/latest.zip /var/lib/docker/volumes/office-in/_data/back.zip
  docker rm -f office > /dev/null
  is "it is restored in the office" docker run --rm --network office "${OFFICE_ENV[@]}" -v office-data:/data -v office-in:/in "$(docker inspect -f '{{.Image}}' sales-suite)" node server/server.mjs restore /in/back.zip
  office
  office_truth > /tmp/now
  if cmp -s "$WORK/back.truth" /tmp/now; then ok "every record, every file and everybody is there"; else bad "the way back"; diff "$WORK/back.truth" /tmp/now | cut -c 1-200 | head -n 20; fi
  people leave "$(site)"
  at_office old "$OFFICE"
  at_office everybody "$OFFICE" office
  at_office leave "$OFFICE"
  docker rm -f office office-database > /dev/null
}

# in_latest <word>: the newest backup holds a record with it.
in_latest() {
  python3 - "$1" << 'END'
import sys, zipfile
z = zipfile.ZipFile('/var/backups/sales-suite/latest.zip')
sys.exit(0 if any(sys.argv[1].encode() in z.read(n) for n in z.namelist() if n.startswith('tables/o_')) else 1)
END
}
backups() {
  people in "$(site)" dana
  # Due when the next hour begins, and not before: see "daily".
  local hour; hour=$(TZ=America/Denver date -d '+1 hour' +%-H)
  is "the first daily backup came by itself" bash -c 'for _ in $(seq 60); do ls /var/backups/sales-suite/sales-suite-2*.zip && exit 0; sleep 10; done; exit 1'
  people hour "$(site)" "$hour"
  { echo "$hour"; date +%s; ls /var/backups/sales-suite; } > "$WORK/hour"

  all > "$WORK/two"
  is "a backup by hand" sales-suite backup
  sed 's/^/        /' /tmp/said
  same "nobody else may read it" "$(stat -c '%a %u' /var/backups/sales-suite /var/backups/sales-suite/sales-suite-backup-*.zip | sort -u | tr '\n' ' ')" "600 1000 700 1000 "
  if [ "$(id -u ubuntu 2> /dev/null)" = 1000 ]; then is "but the user that copies it to another computer" sudo -u ubuntu cat /var/backups/sales-suite/latest.zip; fi
  cp /var/backups/sales-suite/latest.zip /root/two.zip
  people make "$(site)" Three; all > "$WORK/three"
  is "restore without a file shows the backups" sales-suite restore
  sed 's/^/        /' /tmp/said
  head -c 3000 /root/two.zip > /root/other.zip
  isnt "a file that is cut off is refused" sales-suite restore --yes /root/other.zip
  sed 's/^/        /' /tmp/said
  isnt "a file that isn't there too" sales-suite restore --yes gone.zip
  isnt "without the word YES nothing happens" bash -c 'echo no | sales-suite restore /root/two.zip'
  says "and the question names the backup of now" 'The state of now is kept in /var/backups/sales-suite/sales-suite-before-restore-'
  unchanged "nothing changed" "$WORK/three"

  echo "        a restore that is cut off"
  systemctl stop sales-suite-check.timer
  setsid sales-suite restore --yes /root/two.zip > /tmp/cut 2>&1 &
  local restore=$!
  for _ in $(seq 1200); do [ "$(cat /var/lib/sales-suite/changing 2> /dev/null)" = "kept restore" ] && [[ "$(docker ps --no-trunc --format '{{.Command}}' --filter label=com.docker.compose.oneoff=True)" == *'server.mjs restore'* ]] && break; sleep 0.1; done
  kill -9 -- "-$restore" 2> /dev/null
  same "it was cut off in the middle" "$(cat /var/lib/sales-suite/changing)" "kept restore"
  is "is put right by itself" sales-suite check
  systemctl start sales-suite-check.timer
  unchanged "with all data" "$WORK/three"
  nothing_left

  is "a restore" bash -c 'cd /root && echo YES | sales-suite restore two.zip'
  unchanged "brings the state of then" "$WORK/two"
  isnt "latest.zip isn't the state that was just replaced" in_latest Three
  nothing_left
  is "the state before it can be put back by its name" sales-suite restore --yes "$(find /var/backups/sales-suite -name '*before-restore*' -printf '%T@ %f\n' | sort -n | tail -n 1 | cut -d ' ' -f 2)"
  unchanged "with all data" "$WORK/three"
  for day in $(seq 10 25); do touch -d "2026-01-$day" "/var/backups/sales-suite/sales-suite-backup-2026-01-$day-120000.zip"; done
  sales-suite backup > /dev/null
  same "of those made by hand 14 stay" "$(find /var/backups/sales-suite -name 'sales-suite-backup-*' | wc -l)" 14
  is "latest.zip holds what is there now" in_latest Three
  mkdir -p /tmp/full; printf '#!/bin/sh\necho x; echo "x x x 1000 x x"\n' > /tmp/full/df; chmod +x /tmp/full/df
  isnt "on a full disk no backup begins" env PATH="/tmp/full:$PATH" sales-suite backup
  says "and it says why" 'The disk is too full'
  isnt "and no update either" env PATH="/tmp/full:$PATH" sales-suite update
  docker stop sales-suite > /dev/null
  is "a backup while the program is stopped" sales-suite backup
  docker start sales-suite > /dev/null
}

updates() {
  is "the program runs" bash -c 'for _ in $(seq 90); do docker inspect -f "{{.State.Health.Status}}" sales-suite | grep -qx healthy && exit 0; sleep 2; done; exit 1'
  # Not Caddy: the one of the tests gives way to the true one here.
  runs() { docker ps --format '{{.Names}} {{.ID}}' | grep -v caddy | sort; }
  local before; before=$(runs)
  is "an update when there is nothing newer" sales-suite update
  sed 's/^/        /' /tmp/said
  same "stops nothing" "$(runs)" "$before"
  all > "$WORK/before"
  program 1.1.0
  is "an update, asked for the way of the guide for one person" sh "$FOLDER/aws/update.sh"
  sed 's/^/        /' /tmp/said
  same "brings the new version" "$(version)" 1.1.0
  unchanged "with all data" "$WORK/before"
  same "a backup before it" "$(find /var/backups/sales-suite -name '*before-update*' | wc -l)" 1
  nothing_left
  people in "$(site)" dana
  people make "$(site)" Four; all > "$WORK/before"

  program 1.2.0 unbuildable
  isnt "a version that can't be built" sales-suite update
  same "changes nothing" "$(version)" 1.1.0
  program 1.3.0 ends
  isnt "a version that ends at its start, after it damaged the data" sales-suite update
  sed 's/^/        /' /tmp/said
  same "the version before runs again" "$(version)" 1.1.0
  unchanged "with all data" "$WORK/before"
  is "what the new one said is kept" grep -q 'damaged everything' /var/log/sales-suite-update.log
  nothing_left
  program 1.3.0 hangs
  isnt "a version that never gets ready" env WAIT_SECONDS=90 sales-suite update
  same "goes back" "$(version)" 1.1.0
  unchanged "with all data" "$WORK/before"
  nothing_left

  echo "        an update that is cut off, twice"
  program 1.3.0 ends
  systemctl stop sales-suite-check.timer
  cut_off
  is "is put right by itself" sales-suite check
  sed 's/^/        /' /tmp/said
  same "the version before runs again" "$(version)" 1.1.0
  unchanged "with all data" "$WORK/before"
  put_aside
  # The machine is switched off in the middle of this one: see "restarted".
  cut_off
}
# Starts an update to a version that damages the data, and kills it when that has happened.
cut_off() {
  setsid sales-suite update > /tmp/cut 2>&1 &
  local update=$!
  for _ in $(seq 1800); do grep -q 'damaged everything' <<< "$(docker logs sales-suite 2>&1)" && break; sleep 1; done
  kill -9 -- "-$update" 2> /dev/null
  same "it was cut off in the middle" "$(cat /var/lib/sales-suite/changing)" "kept update"
}
# The new version ran, so somebody might have worked with its data: that is kept, and the command says how to use it and how to delete it.
put_aside() {
  sales-suite status > /tmp/said 2>&1
  cp /tmp/said /tmp/kept
  says "the newer data is kept beside it, and status says so" 'the database sales_newer_'
  local sql when; sql=$(sed -n 's/^ *sudo docker compose .* -c "\(ALTER .*\)"$/\1/p' /tmp/said); when=$(sed -n 's/.*the database sales_newer_\([0-9]*\) .*/\1/p' /tmp/said)
  database() { docker compose -p sales-suite exec -T database "$@"; }
  same "with what the new version did to it" "$(database psql -U sales -d "sales_newer_$when" -Atc "SELECT DISTINCT lastname FROM o_lead")" damaged
  docker stop sales-suite > /dev/null
  is "the line that takes it into use works" database psql -U sales -d postgres -c "$sql"
  same "and the one of now has the older name" "$(database psql -U sales -d postgres -Atc "SELECT string_agg(datname, ' ' ORDER BY datname) FROM pg_database WHERE datname LIKE 'sales%'")" "sales sales_older_$when"
  is "back again" database psql -U sales -d postgres -c "ALTER DATABASE sales RENAME TO sales_newer_$when; ALTER DATABASE sales_older_$when RENAME TO sales"
  docker start sales-suite > /dev/null
  is "the program runs" bash -c 'for _ in $(seq 90); do docker inspect -f "{{.State.Health.Status}}" sales-suite | grep -qx healthy && exit 0; sleep 2; done; exit 1'
  is "the line that deletes it works" bash -c "$(sed -n 's/.*this deletes it: //p' /tmp/kept | sed 's/ exec database/ exec -T database/')"
  nothing_left
}
nothing_left() {
  same "nothing is left over" "$(find /var/lib/sales-suite -mindepth 1 -maxdepth 1 -printf '%f\n' | sort | tr '\n' ' ')$(ls -A /var/lib/sales-suite/exchange)$(ls -d /opt/sales-suite?* 2> /dev/null)$(docker images --format '{{.Repository}}:{{.Tag}}' | grep '^sales-suite' | tr '\n' ' ')$(docker compose -p sales-suite exec -T database psql -U sales -d postgres -Atc "SELECT count(*) FROM pg_database WHERE datname LIKE 'sales%'")" "data exchange sales-suite:latest 1"
}

# "backups" changed the hour of the daily backup to the one that began next.
daily() {
  local hour begun; hour=$(sed -n 1p "$WORK/hour"); begun=$(sed -n 2p "$WORK/hour")
  new() { find /var/backups/sales-suite -name 'sales-suite-2*.zip' -newermt "@$begun" -printf '%TH %f\n' | sort; }
  for _ in $(seq 420); do [ -n "$(new)" ] && break; sleep 10; done
  new | sed 's/^/        /'
  same "the daily backup came by itself, once, and in its hour or as soon as the server ran again" "$(new | wc -l) $([ "$(new | head -n 1 | cut -c 1-2)" -ge "$hour" ] && echo not before)" "1 not before"
  is "and it is a good one" sales-suite restore --yes "$(new | cut -d ' ' -f 2)"
  people in "$(site)" dana
}

# After the machine was started again.
restarted() {
  is "after a restart it answers by itself" bash -c 'for _ in $(seq 180); do [ -e /var/lib/sales-suite/changing ] || curl -fsS -m 5 https://'$ADDRESS'/api/health && [ ! -e /var/lib/sales-suite/changing ] && exit 0; sleep 4; done; exit 1'
  same "the version before the update that was cut off" "$(version)" 1.1.0
  unchanged "with all data" "$WORK/before"
  is "status finds nothing wrong" bash -c 'for _ in $(seq 20); do sales-suite status && exit 0; sleep 6; done; exit 1'
  sed 's/^/        /' /tmp/said
  put_aside
  program 1.5.0
  is "the next update works" sales-suite update
  same "and brings the newest version" "$(version)" 1.5.0
  unchanged "with all data" "$WORK/before"
  nothing_left
  people in "$(site)" dana
}

# Takes about 25 minutes: a certificate that counts for 25 minutes is renewed before it ends.
renewal() {
  pebble_config 1500
  docker restart pebble > /dev/null; trust_pebble
  trusting_caddy
  docker compose -p sales-suite -f "$FOLDER/compose.team.yaml" --env-file /etc/sales-suite/settings rm -sf caddy > /dev/null 2>&1
  docker volume rm sales-suite_certificates > /dev/null
  docker compose -p sales-suite -f "$FOLDER/compose.team.yaml" --env-file /etc/sales-suite/settings up -d > /dev/null 2>&1
  is "a new certificate" bash -c 'for _ in $(seq 60); do curl -fsS -m 5 https://'$ADDRESS'/api/health && exit 0; sleep 2; done; exit 1'
  local first; first=$(serial); echo "        $(serial -enddate) $first"
  for _ in $(seq 160); do sleep 10; [ "$(serial)" = "$first" ] || break; done
  echo "        $(date) $(serial -enddate) $(serial)"
  if [ "$(serial)" != "$first" ] && page /api/health > /dev/null; then ok "it was renewed by itself"; else bad "it was not renewed"; fi
}

# Last of all.
rest() {
  same "nothing ran out of memory" "$(sed -n 's/^oom_kill //p' /sys/fs/cgroup/memory.events 2> /dev/null || echo 0)" 0
  echo "        most memory used at once: $(($(cat /sys/fs/cgroup/memory.peak 2> /dev/null || echo 0) / 1048576)) MB, with the files Linux keeps in memory; on the disk: $(df -h / | awk 'NR == 2 { print $3 }')"
  is "status finds nothing wrong" sales-suite status
}

case ${1:-} in
  address) address_changes;;
  prepare|launch|stranger|move|backups|updates|restarted|renewal|daily|rest) "$1";;
  *) sed -n '2,9p' "$0"; exit 2;;
esac
echo "== $1: $BAD faults"
[ "$BAD" -eq 0 ]
