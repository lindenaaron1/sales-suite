#!/bin/sh
# Launch script for a new Ubuntu server on Amazon Lightsail: paste the whole text under "Add launch script".
# It installs Docker, gets Sales Suite from GitHub and starts it. It holds no secret and can run twice without harm.
# Sales Suite listens only inside the server (127.0.0.1). Use aws/connect on your own computer to reach it.
# Lightsail runs this text with plain sh, so it uses nothing that only bash knows.
set -eu

# Your time zone, so that the program's "today" is your day. Change it here before you paste the text, for example
# America/Denver, America/Phoenix or America/Los_Angeles: with the underscore, and without spaces.
TIME_ZONE=${TIME_ZONE:-America/New_York}

NAME=sales-suite
PORT=4620
REPO_URL=${REPO_URL:-https://github.com/lindenaaron1/$NAME.git}
FOLDER=/opt/$NAME
export DEBIAN_FRONTEND=noninteractive HOME="${HOME:-/root}"

say() { echo "[$NAME] $*"; }
if [ "$(id -u)" -ne 0 ]; then echo "Run this with sudo: sudo sh $FOLDER/aws/launch.sh"; exit 1; fi
# aws/team-launch.sh sets ONLY_MACHINE: then this script makes the machine ready and starts nothing.
if [ -z "${ONLY_MACHINE:-}" ] && [ -e "/etc/$NAME" ]; then
  say "This server runs Sales Suite for a team. Type: sudo sales-suite status"; exit 1
fi

# A network can fail for a moment, and a new server may still be busy with its own first updates.
again() {
  tries=1
  until "$@"; do
    if [ "$tries" -ge 15 ]; then say "This did not work: $*"; return 1; fi
    tries=$((tries + 1)); say "Trying again in 20 seconds"; sleep 20
  done
}
# shellcheck disable=SC2329 # called by "again"
apt_get() {
  # An installation that a restart cut off is finished first. While another one is at work this fails, and apt-get waits for it.
  dpkg --configure -a > /dev/null 2>&1 || true
  apt-get -y -o DPkg::Lock::Timeout=1800 "$@"
}

say "Installing the basics and automatic security updates"
again apt_get update --error-on=any
again apt_get install ca-certificates curl git gpg tzdata unattended-upgrades
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
# Corrections of Ubuntu that need a restart get it at night. It takes about a minute, and the program goes on by itself.
printf 'Unattended-Upgrade::Automatic-Reboot "true";\nUnattended-Upgrade::Automatic-Reboot-Time "04:30";\n' > /etc/apt/apt.conf.d/52$NAME

if ! docker compose version > /dev/null 2>&1; then
  say "Installing Docker"
  install -m 0755 -d /etc/apt/keyrings
  again curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  # The fingerprint of the key that Docker signs its packages with.
  if [ "$(gpg --show-keys --with-colons /etc/apt/keyrings/docker.asc | awk -F: '$1 == "pub" { p = 1; next } p && $1 == "fpr" { print $10; p = 0 }')" != 9DC858229FC7DD38854AE2D88D81803C0EBFCD88 ]; then
    rm -f /etc/apt/keyrings/docker.asc; say "Docker's key is not the expected one. Nothing was installed from there."; exit 1
  fi
  chmod a+r /etc/apt/keyrings/docker.asc
  # In a shell of its own: that file has a NAME too.
  # shellcheck source=/dev/null
  CODENAME=$(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}")
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $CODENAME stable" > /etc/apt/sources.list.d/docker.list
  # The logs of the program can't fill the disk.
  mkdir -p /etc/docker
  [ -e /etc/docker/daemon.json ] || echo '{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }' > /etc/docker/daemon.json
  again apt_get update --error-on=any
  again apt_get install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
if command -v systemctl > /dev/null; then systemctl enable --now docker; fi
if id ubuntu > /dev/null 2>&1; then usermod -aG docker ubuntu; fi

# The line in fstab comes last, so a file without it is one that was cut off.
if [ "${NO_SWAP:-}" != 1 ] && ! grep -q '^/swapfile ' /etc/fstab; then
  say "Adding 2 GB of swap memory"
  swapoff /swapfile 2> /dev/null || true
  rm -f /swapfile
  if ! fallocate -l 2G /swapfile; then dd if=/dev/zero of=/swapfile bs=1M count=2048; fi
  chmod 600 /swapfile
  mkswap /swapfile > /dev/null
  swapon /swapfile || say "Swap memory could not be switched on now; it will be after a restart"
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

if [ -n "${ONLY_MACHINE:-}" ]; then exit 0; fi

# shellcheck disable=SC2329 # called by "again"
get_program() {
  rm -rf "$FOLDER.new"
  git clone --depth 1 "$REPO_URL" "$FOLDER.new" && mv "$FOLDER.new" "$FOLDER"
}
if [ -d "$FOLDER/.git" ]; then
  say "Already there: $FOLDER"
else
  say "Getting the program"
  again get_program
fi

say "Building and starting (this takes a few minutes)"
cd "$FOLDER"
# The daily backups lie outside of Docker. The user "ubuntu" has the same number as the program's own user in its container, so it
# can copy them to another computer.
BACKUPS=/var/backups/$NAME
mkdir -p "$BACKUPS"; chown 1000:1000 "$BACKUPS"; chmod 700 "$BACKUPS"
if [ ! -e .env ]; then
  if [ ! -e "/usr/share/zoneinfo/$TIME_ZONE" ]; then say "There is no time zone $TIME_ZONE; this server goes by UTC."; TIME_ZONE=UTC; fi
  printf 'TZ=%s\nBACKUPS=%s\n' "$TIME_ZONE" "$BACKUPS" > .env
fi
# The server's own clock too, so that the restart at night comes at night here.
zone=$(sed -n 's/^TZ=//p' .env)
if [ -n "$zone" ] && [ -e "/usr/share/zoneinfo/$zone" ]; then ln -sfn "/usr/share/zoneinfo/$zone" /etc/localtime; echo "$zone" > /etc/timezone; fi
again docker compose up -d --build

tries=0
while [ "$tries" -lt 120 ]; do
  if curl -fs "http://127.0.0.1:$PORT/api/health" > /dev/null; then say "READY"; exit 0; fi
  tries=$((tries + 1)); sleep 5
done
say "It has not answered yet. Look at the log with: sudo docker compose -f $FOLDER/compose.yaml logs"
exit 1
