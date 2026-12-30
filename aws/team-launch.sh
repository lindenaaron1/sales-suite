#!/bin/sh
# Launch script for a new Ubuntu server on Amazon Lightsail that holds Sales Suite for a team: paste the whole text under
# "Add launch script". The guide is TEAM-GUIDE-AWS.md. It installs Docker, gets Sales Suite from GitHub, and starts it with
# its database and with Caddy, which brings HTTPS. It holds no secret and can run twice without harm.
# For one person alone, use aws/launch.sh instead.
# Lightsail runs this text with plain sh, so it uses nothing that only bash knows.
set -eu

# Your time zone, so that the program's "today" is your day. Change it here before you paste the text, for example
# America/Denver, America/Phoenix or America/Los_Angeles: with the underscore, and without spaces.
TIME_ZONE=${TIME_ZONE:-America/New_York}

NAME=sales-suite
REPO_URL=${REPO_URL:-https://github.com/lindenaaron1/$NAME.git}
FOLDER=/opt/$NAME
export TIME_ZONE REPO_URL DEBIAN_FRONTEND=noninteractive HOME="${HOME:-/root}"

say() { echo "[$NAME] $*"; }
if [ "$(id -u)" -ne 0 ]; then echo "Run this with sudo: sudo sh $FOLDER/aws/team-launch.sh"; exit 1; fi
if [ -d "$FOLDER" ] && [ ! -e /etc/$NAME ] && [ -e "$FOLDER/.env" ]; then
  say "This server already runs Sales Suite for one person. Make a new server for the team, and take your data along with a backup."
  exit 1
fi

# Whoever types "sales-suite" meanwhile waits for the end of this.
exec 9> /run/lock/$NAME
flock 9
export SALES_SUITE_LOCKED=1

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
# shellcheck disable=SC2329 # called by "again"
get_program() {
  rm -rf "$FOLDER.new"
  git clone --quiet --depth 1 "$REPO_URL" "$FOLDER.new" && mv "$FOLDER.new" "$FOLDER"
}

if [ -d "$FOLDER/.git" ]; then
  say "Already there: $FOLDER"
else
  say "Getting the program"
  again apt_get update --error-on=any
  again apt_get install ca-certificates git
  again get_program
fi
sh "$FOLDER/aws/sales-suite.sh" install

ONLY_MACHINE=1 sh "$FOLDER/aws/launch.sh"
sh "$FOLDER/aws/sales-suite.sh" set-up
