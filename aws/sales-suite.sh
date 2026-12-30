#!/bin/sh
# The command "sales-suite" on a server for a team (TEAM-GUIDE-AWS.md). aws/team-launch.sh puts it in place.
# Everything is in functions, and the last line starts them and never comes back, so that this file may be replaced while it runs.
set -u

NAME=sales-suite
FOLDER=${FOLDER:-/opt/$NAME}
NEW=$FOLDER.new
SETTINGS=${SETTINGS:-/etc/$NAME/settings}
# The program's files, and a backup on its way back in.
PLACE=${PLACE:-/var/lib/$NAME}
DATA=$PLACE/data
EXCHANGE=$PLACE/exchange
# Says how far an update or a restore got, so that a power cut in the middle does no harm.
STATE=$PLACE/changing
BACKUPS=${BACKUPS:-/var/backups/$NAME}
LOCK=${LOCK:-/run/lock/$NAME}
LOG=${LOG:-/var/log/$NAME-update.log}
# How long the program may take to start, with all the changes a new version makes to the database.
WAIT_SECONDS=${WAIT_SECONDS:-900}
export HOME="${HOME:-/root}" DEBIAN_FRONTEND=noninteractive

say() { echo "$*"; }
stop_here() { echo "$*" >&2; exit 1; }

usage() {
  cat << 'END'
sudo sales-suite claim-code      the address and the one-time code for the first admin
sudo sales-suite status          whether all is well
sudo sales-suite address         shows the address; with a name behind it (crm.example.com) uses that name; with "auto" the server's own
sudo sales-suite backup          makes a backup now (one is made every day by itself)
sudo sales-suite restore         shows the backups; with a file behind it puts that one back
                                 (--admin=<sign-in name>: the admin who signs in first after it)
sudo sales-suite update          gets the newest version, with a backup before it
sudo sales-suite reset-admin     for an admin who lost the password or the authenticator app
sudo sales-suite log             the last lines the program wrote
END
}

# ---------------------------------------------------------------- settings

setting() { sed -n "s/^$1=//p" "$SETTINGS" 2> /dev/null | tail -n 1; }
# put NAME value [NAME value ...]. A disk without any room must not cut the file off: it holds the password of the database.
put() {
  ( umask 077; if [ -e "$SETTINGS" ]; then cat "$SETTINGS"; fi > "$SETTINGS.new" ) || return 1
  while [ $# -ge 2 ]; do
    ( umask 077; { grep -v "^$1=" "$SETTINGS.new"; [ $? -le 1 ] && echo "$1=$2"; } > "$SETTINGS.next" ) && mv "$SETTINGS.next" "$SETTINGS.new" || return 1
    shift 2
  done
  grep -q '^DATABASE_PASSWORD=.' "$SETTINGS.new" && mv "$SETTINGS.new" "$SETTINGS"
}

# ---------------------------------------------------------------- Docker

# compose <folder of the version> ...
compose() {
  at=$1; shift
  docker compose --project-name "$NAME" --env-file "$SETTINGS" -f "$at/compose.team.yaml" "$@"
}
sql() { compose "$FOLDER" exec -T database psql -v ON_ERROR_STOP=1 -qAtX -U sales -d postgres -c "$1" < /dev/null; }
# This server's program answers through Caddy. "strict": and the certificate is a good one.
answers() {
  if [ "${1:-}" = strict ]; then ask /api/health; else ask /api/health -k; fi | grep -q "\"app\":\"$NAME\""
}
answers_soon() { answers || { sleep 15; answers; }; }
ask() {
  path=$1; shift
  curl -fsS -m 8 "$@" --connect-to "$(setting SITE):443:127.0.0.1:443" "https://$(setting SITE)$path" 2> /dev/null
}
nobody_claimed() { ask /api/team/state -k | grep -q '"step":"claim"'; }
healthy() { [ "$(docker inspect -f '{{.State.Running}} {{.State.Health.Status}}' "$NAME" 2> /dev/null)" = "true healthy" ]; }
starts() { docker inspect -f '{{.RestartCount}}' "$NAME" 2> /dev/null || echo 0; }
wait_healthy() {
  until_then=$(($(date +%s) + WAIT_SECONDS)); most=$(($(starts) + 5))
  while [ "$(date +%s)" -lt "$until_then" ]; do
    if healthy; then return 0; fi
    # It ends again and again: waiting longer changes nothing.
    if [ "$(starts)" -ge "$most" ]; then return 1; fi
    sleep 3
  done
  return 1
}
# A command of the program itself, also when the program is stopped.
program() {
  if healthy; then docker exec -i "$NAME" node server/server.mjs "$@" < /dev/null
  else compose "$FOLDER" run --rm --no-deps -T "$NAME" node server/server.mjs "$@" < /dev/null; fi
}

# ---------------------------------------------------------------- the address

is_public_ipv4() {
  echo "$1" | awk -F. '
    NF != 4 { exit 1 }
    { for (i = 1; i <= 4; i++) if ($i !~ /^(0|[1-9][0-9]?[0-9]?)$/ || $i > 255) exit 1 }
    $1 == 0 || $1 == 10 || $1 == 127 || $1 >= 224 || ($1 == 100 && $2 >= 64 && $2 < 128) || ($1 == 169 && $2 == 254) || ($1 == 172 && $2 >= 16 && $2 < 32) || ($1 == 192 && $2 == 168) { exit 1 }'
}
# What AWS says inside the server: with a static IP that one. Nothing leaves the machine for it.
own_address() {
  token=$(curl -fsS -m 3 --noproxy '*' -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' http://169.254.169.254/latest/api/token 2> /dev/null) || return 1
  found=$(curl -fsS -m 3 --noproxy '*' -H "X-aws-ec2-metadata-token: $token" http://169.254.169.254/latest/meta-data/public-ipv4 2> /dev/null) || return 1
  is_public_ipv4 "$found" && echo "$found"
}
# Goes along when the server has got another address, for example the static IP. True when something changed.
follow_address() {
  [ "$(setting ADDRESS_FROM)" = name ] && return 1
  now=$(own_address) || return 1
  [ "$now" != "$(setting SITE)" ] || return 1
  put SITE "$now" CERTIFICATE_PROFILE shortlived ADDRESS_FROM server
}
wait_certificate() {
  tries=0
  until answers strict; do
    tries=$((tries + 1)); if [ "$tries" -ge "${1:-60}" ]; then return 1; fi
    sleep 5
  done
}
no_certificate() {
  say "https://$(setting SITE) doesn't answer with a certificate yet."
  say "Look at the server's page at AWS, tab Networking: under IPv4 Firewall both HTTP (80) and HTTPS (443) have to be open to any address. Then type the same line again."
  say "The last word about it from Caddy, which gets the certificate:"
  compose "$FOLDER" logs --no-log-prefix --tail 400 caddy 2> /dev/null | grep -E '"level":"error","ts":[0-9.]+,"logger":"(tls|http\.acme_client)' | tail -n 1 | cut -c 1-600
}

address() {
  if [ $# -eq 0 ]; then say "https://$(setting SITE)"; return 0; fi
  was_site=$(setting SITE); was_profile=$(setting CERTIFICATE_PROFILE); was_from=$(setting ADDRESS_FROM)
  mine=$(own_address) || mine=""
  site=$(echo "$1" | tr '[:upper:]' '[:lower:]' | sed -e 's|^https\{0,1\}://||' -e 's|/.*$||')
  if [ "$site" = auto ]; then
    [ -n "$mine" ] || stop_here "This server doesn't tell its own address. Type it: sudo sales-suite address 203.0.113.10"
    site=$mine; from=server; profile=shortlived
  elif is_public_ipv4 "$site"; then
    if [ -n "$mine" ] && [ "$mine" != "$site" ]; then stop_here "This server's address is $mine, not $site. Nothing was changed."; fi
    if [ -n "$mine" ]; then from=server; else from=name; fi
    profile=shortlived
  else
    echo "$site" | grep -Eq '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$' || stop_here "This is not a web address a certificate can be made for: $1. It looks like crm.example.com"
    leads=$(getent ahostsv4 "$site" | awk '{ print $1 }' | sort -u | tr '\n' ' ' | sed 's/ $//')
    if [ -z "$leads" ]; then stop_here "$site leads nowhere yet. Make an A record for it with the address ${mine:-of this server}, wait a few minutes, and type this again. Nothing was changed."; fi
    if [ -n "$mine" ] && [ "$leads" != "$mine" ]; then stop_here "$site leads to $leads, but this server is $mine. Correct the A record, wait a few minutes, and type this again. Nothing was changed."; fi
    from=name; profile=classic
  fi
  put SITE "$site" CERTIFICATE_PROFILE "$profile" ADDRESS_FROM "$from" || stop_here "The settings could not be written. Perhaps the disk is full. Nothing was changed."
  say "Getting the certificate for $site ..."
  if compose "$FOLDER" up -d --quiet-pull 2> /dev/null && wait_healthy && wait_certificate 36; then
    say "Sales Suite is now at https://$site"
    [ "$site" = "$was_site" ] || say "Everybody signs in again there. Invitations that are still open hold the old address: make new ones."
    return 0
  fi
  no_certificate
  if [ -n "$was_site" ] && [ "$was_site" != "$site" ]; then
    put SITE "$was_site" CERTIFICATE_PROFILE "$was_profile" ADDRESS_FROM "$was_from"
    # Caddy starts anew for it: the sentence comes when the old address answers again.
    if compose "$FOLDER" up -d --quiet-pull 2> /dev/null && wait_healthy && wait_certificate 12; then :; fi
    say "The old address stays: https://$was_site"
  fi
  return 1
}

# ---------------------------------------------------------------- backups

free_kb() { df -Pk "$PLACE" | awk 'NR == 2 { print $4 }'; }
# The files and the database, in kB.
size_kb() {
  database=$(sql "SELECT pg_database_size('sales') / 1024" 2> /dev/null) || database=0
  echo $(($(du -sk "$DATA" | cut -f 1) + ${database:-0}))
}
room_for() {
  need=$(($1 + 1048576))
  if [ "$(free_kb)" -lt "$need" ]; then
    say "The disk is too full: this needs $((need / 1024)) MB, and $(($(free_kb) / 1024)) MB are free. The backups are in $BACKUPS; delete old ones there (sudo rm), or take a larger plan."
    return 1
  fi
}
# Runs a command, and shows what it said only when it went wrong.
quietly() {
  if "$@" > "$PLACE/said" 2>&1; then rm -f "$PLACE/said"; return 0; fi
  tail -n 20 "$PLACE/said"; rm -f "$PLACE/said"
  return 1
}
# Not those from before a restore: they hold what was just replaced.
newest_backup() { find "$BACKUPS" -maxdepth 1 -name '*.zip' ! -name "$NAME-before-restore-*" -type f -printf '%T@ %f\n' | sort -n | tail -n 1 | cut -d ' ' -f 2-; }
# "latest.zip" is always the newest one, for copying it to another computer.
link_latest() { latest=$(newest_backup); if [ -n "$latest" ]; then ln -sfn "$latest" "$BACKUPS/latest.zip"; else rm -f "$BACKUPS/latest.zip"; fi; }
# take_backup <backup|before-update|before-restore> [how many of this kind stay]
take_backup() {
  room_for "$(size_kb)" || return 1
  file=$NAME-$1-$(date +%Y-%m-%d-%H%M%S).zip
  while [ -e "$BACKUPS/$file" ]; do sleep 1; file=$NAME-$1-$(date +%Y-%m-%d-%H%M%S).zip; done
  if ! quietly program backup "/backups/$file" || [ ! -s "$BACKUPS/$file" ]; then rm -f "$BACKUPS/$file"; return 1; fi
  link_latest
  if [ -n "${2:-}" ]; then
    # shellcheck disable=SC2012 # the names are ours
    ls -1 "$BACKUPS/$NAME-$1"-2*.zip | sort -r | tail -n "+$(($2 + 1))" | while read -r old; do rm -f "$old"; done
  fi
  LAST_BACKUP=$BACKUPS/$file
}
# What was there before a restore may be in no other file. So these go by their age and never by their number, only when a restore has
# worked, and never the file that was just put back.
drop_old() { find "$BACKUPS" -maxdepth 1 -type f -name "$NAME-before-restore-*.zip" -mmin +20160 ! -samefile "$1" -delete 2> /dev/null; }
backup() {
  if take_backup backup 14; then say "The backup is good: $LAST_BACKUP ($(du -h "$LAST_BACKUP" | cut -f 1))"; return 0; fi
  say "No backup was made. The older ones are untouched, in $BACKUPS"
  return 1
}
list_backups() {
  say "The backups on this server, the newest last:"
  find "$BACKUPS" -maxdepth 1 -name '*.zip' -type f -printf '%T@   %f  (%k kB)\n' | sort -n | cut -d ' ' -f 2-
  say "Put one back: sudo sales-suite restore <file>"
}

# ---------------------------------------------------------------- a change with a way back

phase() { cut -d ' ' -f 1 "$STATE" 2> /dev/null; }
kind() { cut -d ' ' -f 2 "$STATE" 2> /dev/null; }
# at_phase <keeping|kept|works|back> <update|restore> [what becomes of the data of now]
at_phase() { echo "$1 $2${3:+ $3}" > "$STATE.new" && sync "$STATE.new" && mv "$STATE.new" "$STATE" && sync "$PLACE"; }
IMAGES="$NAME postgres:16 caddy:2-alpine"
image_before() { echo "$NAME-before/$(echo "$1" | tr ':' '-')"; }
drop_images() { docker rmi "$NAME:new" > /dev/null 2>&1; for image in $IMAGES; do docker rmi "$(image_before "$image")" > /dev/null 2>&1; done; docker image prune -f > /dev/null 2>&1; return 0; }
# shellcheck disable=SC2086 # these are several words
images_before() { for image in ${1:-$IMAGES}; do docker tag "$image" "$(image_before "$image")" || return 1; done; }
# Those that were kept.
images_back() { for image in $IMAGES; do if docker image inspect "$(image_before "$image")" > /dev/null 2>&1; then docker tag "$(image_before "$image")" "$image"; fi; done; }
# What runs now is the version from before the update.
runs_before() { of_now=$(docker inspect -f '{{.Image}}' "$NAME" 2> /dev/null) && [ "$of_now" = "$(docker image inspect -f '{{.Id}}' "$(image_before "$NAME")" 2> /dev/null)" ]; }

drop_kept() {
  # Those with a longer name are what the program itself leaves of a restore that was cut off.
  for database in $(sql "SELECT datname FROM pg_database WHERE datname IN ('sales_before', 'sales_failed') OR datname ~ '^sales_(restoring|before)_[0-9a-f]{8}$'"); do
    sql "DROP DATABASE IF EXISTS $database WITH (FORCE)" || return 1
  done
  rm -rf "$DATA.before" "$DATA.failed"
}
nobody_reads() { sql "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = 'sales'" > /dev/null; }
# Stops the program and keeps everything as it is now, beside it.
keep_state() {
  room_for "$(size_kb)" || return 1
  at_phase keeping "$1" || return 1
  compose "$FOLDER" stop "$NAME" 2> /dev/null &&
    drop_kept &&
    nobody_reads &&
    { { sql "CREATE DATABASE sales_before TEMPLATE sales STRATEGY FILE_COPY" && cp -al "$DATA" "$DATA.before" && sync; } || { say "The data could not be copied. Perhaps the disk is full."; false; }; } &&
    at_phase kept "$1"
}
# Puts everything back as it was. It can be done again from any point where it was cut off, and once it has begun the new version isn't
# started any more. go_back <what becomes of the data of now>: "failed" is deleted, "newer_<time>" stays beside the old one.
go_back() {
  if [ "$(phase)" != back ]; then
    aside=-; if [ "$(phase)" = kept ]; then aside=$1; fi
    at_phase back "$(kind)" "$aside" || return 1
  fi
  aside=$(cut -d ' ' -f 3 "$STATE")
  no_helpers
  compose "$FOLDER" stop "$NAME" 2> /dev/null
  if [ "$(kind)" = update ]; then
    images_back
  fi
  compose "$FOLDER" up -d --wait database 2> /dev/null || return 1
  if [ "$aside" != - ]; then
    # Without an answer nothing is touched: the copy is all there is.
    copies=$(sql "SELECT count(*) FROM pg_database WHERE datname = 'sales_before'") || return 1
    if [ "$copies" = 1 ]; then
      # Both names change in one step.
      nobody_reads && sql "ALTER DATABASE sales RENAME TO sales_$aside; ALTER DATABASE sales_before RENAME TO sales" || return 1
    fi
    if [ -d "$DATA.before" ]; then
      if [ -d "$DATA" ]; then mv "$DATA" "$DATA.$aside" || return 1; fi
      mv "$DATA.before" "$DATA" || return 1
    fi
  fi
  drop_kept
  rm -rf "$NEW"
  compose "$FOLDER" up -d 2> /dev/null || return 1
  rm -f "$STATE"
  drop_images
}
# Data that somebody may have worked with is never deleted here, only put aside.
newer_data() {
  for newer in $(sql "SELECT datname FROM pg_database WHERE datname LIKE 'sales\\_newer\\_%' ORDER BY 1" 2> /dev/null); do
    when=${newer##*_}
    say "Data from after an update or a restore that was taken back is kept too: the database $newer and the folder $DATA.newer_$when. If people had already worked with it, their work is in there."
    say "To use it in place of the data of now, which then gets the names sales_older_$when and $DATA.older_$when, type these four lines:"
    say "  sudo docker stop $NAME"
    say "  sudo docker compose -p $NAME exec database psql -U sales -d postgres -c \"ALTER DATABASE sales RENAME TO sales_older_$when; ALTER DATABASE $newer RENAME TO sales\""
    say "  sudo mv $DATA $DATA.older_$when && sudo mv $DATA.newer_$when $DATA"
    say "  sudo $NAME update"
    say "This is said each time until that database is gone. When you have looked and miss nothing, this deletes it: sudo docker compose -p $NAME exec database dropdb -U sales $newer && sudo rm -r $DATA.newer_$when"
  done
}
finish() {
  at_phase works "$(kind)" || return 1
  if [ "$(kind)" = update ]; then
    if [ -d "$NEW" ]; then
      rm -rf "$FOLDER.old"
      if [ -d "$FOLDER" ]; then mv "$FOLDER" "$FOLDER.old"; fi
      mv "$NEW" "$FOLDER" || return 1
    fi
    rm -rf "$FOLDER.old"
    sh "$FOLDER/aws/sales-suite.sh" install
  fi
  # As long as it says "works", the timer does the rest.
  drop_kept || { say "The copy of the state before could not be deleted yet. This server tries it again by itself."; return 1; }
  rm -f "$STATE"
  drop_images
}
# A command of the program that a cut-off left running, such as a restore, would change the data under our hands.
no_helpers() {
  for left in $(docker ps -aq --filter "label=com.docker.compose.project=$NAME" --filter label=com.docker.compose.oneoff=True); do docker rm -f "$left" > /dev/null; done
}
# A backup that was being put back holds everybody's data.
no_leftovers() { rm -rf "${EXCHANGE:?}"/* "$PLACE/restoring" "$PLACE/said"; }
# What was there when it was cut off starts again, whichever version it is.
start_there() {
  if docker inspect "$NAME" > /dev/null 2>&1; then docker start "$NAME" > /dev/null 2>&1
  elif [ "$(kind)" = update ] && [ -d "$NEW" ]; then compose "$NEW" up -d 2> /dev/null
  else compose "$FOLDER" up -d 2> /dev/null; fi
}
# Somebody may have worked with the data since the copy was made. Only a program that is known not to have started since rules it out.
maybe_used() { began=$(docker inspect -f '{{.State.StartedAt}}' "$NAME" 2> /dev/null) && [ -n "$began" ] && began=$(date -d "$began" +%s) && [ "$began" -lt "$(stat -c %Y "$STATE")" ] && return 1; return 0; }
newer_name() { echo "newer_$(date +%Y%m%d%H%M%S)"; }
# Docker keeps the last looks at the health of a program, also of one that is stopped.
was_well() { docker inspect -f '{{range .State.Health.Log}}{{.ExitCode}} {{end}}' "$NAME" 2> /dev/null | grep -qw 0; }
back_again() {
  if wait_healthy; then say "Everything is as it was before."; else say "Everything is in place as it was before, but Sales Suite doesn't start. Look at its log: sudo sales-suite log"; fi
}
# The database runs and answers, if need be with its version from before the update.
database_up() {
  compose "$FOLDER" up -d --wait database 2> /dev/null && sql "SELECT 1" > /dev/null && return 0
  [ "$(kind)" = update ] && docker tag "$(image_before postgres:16)" postgres:16 2> /dev/null && compose "$FOLDER" up -d --wait database 2> /dev/null && sql "SELECT 1" > /dev/null
}
# After a power cut in the middle of an update or a restore. The data of now may hold new work, so the copy takes its place only when
# the program doesn't start with it. True when all is settled and nothing had to be put aside.
recover() {
  if [ ! -e "$STATE" ]; then no_leftovers; return 0; fi
  say "The last $(kind) was cut off."
  no_helpers; no_leftovers
  if [ "$(phase)" = works ]; then finish; return; fi
  if [ "$(phase)" = kept ]; then
    if ! database_up; then say "The database doesn't answer, so nothing was touched."; where_all_is; return 1; fi
    used=""; if maybe_used; then used=1; fi
    # The program of a restore is the same as before it, so its health says nothing about the new data.
    worked=""; if [ "$(kind)" = update ] && was_well; then worked=1; fi
    # A restore starts the program only when all is in place, so one that didn't get there is taken back.
    if [ -z "$used" ] && [ "$(kind)" = restore ]; then
      go_back failed || { could_not_go_back; return 1; }
      back_again; return 0
    fi
    if start_there && wait_healthy; then
      if [ "$(kind)" = restore ]; then finish && say "The program runs with the data of now, so the restore counts as done. If Sales Suite ran well before it, the state of then is in a backup: sudo sales-suite restore shows them."
      # Somebody started the version before again: then the data of now is the right one too, and only the program goes back.
      elif runs_before; then at_phase keeping update; go_back - && back_again
      else finish && say "The new version works. The update is done."; fi
      return
    fi
    if [ -n "$worked" ] && ! runs_before; then
      finish; say "The new version had worked, but doesn't start now. The data stays as it is. Look at the log: sudo sales-suite log"; return 0
    fi
    if [ -n "$used" ]; then aside=$(newer_name); else aside=failed; fi
    go_back "$aside" || { could_not_go_back; return 1; }
  else
    go_back - || { could_not_go_back; return 1; }
  fi
  # Before the wait, in which a window may be closed.
  case $aside in newer_*) newer_data; back_again; return 1;; esac
  back_again
}
could_not_go_back() {
  say "Going back didn't work."; where_all_is
}
where_all_is() {
  say "The records are safe: in the database, in $DATA or $DATA.before, and in the backups in $BACKUPS"
  say "Look at the log with: sudo sales-suite log. This server tries again by itself every few minutes."
}

# Only an admin gets in first after a restore. With more than one the person says who, for an old backup can hold somebody who has left.
# choose_admin <what "check" said about the file>
choose_admin() {
  admins=$(sed -n 's/^Admins who can sign in: //p' "$1" | tr -d ' ')
  case $admins in *,*) ;; *) [ -n "$admin" ] && [ -n "$admins" ] || return 0;; esac
  if [ -z "$admin" ]; then
    say "This backup has more than one admin: $(echo "$admins" | sed 's/,/, /g')"
    if [ -n "$sure" ]; then say "Say who signs in first: --admin=<sign-in name>"; return 1; fi
    printf 'Which of them signs in first and looks at the list of people? Nobody else gets in before. The sign-in name: '
    read -r admin || admin=""
  fi
  admin=$(echo "$admin" | tr '[:upper:]' '[:lower:]' | tr -d ' ')
  if [ -n "$admin" ]; then case ",$admins," in *",$admin,"*) return 0;; esac; fi
  say "This is not the sign-in name of an admin of this backup. They are: $(echo "$admins" | sed 's/,/, /g')"
  return 1
}
restore() {
  sure=""; admin=""
  while [ $# -gt 0 ]; do
    case $1 in --yes) sure=1;; --admin=*) admin=${1#--admin=};; *) break;; esac
    shift
  done
  if [ $# -eq 0 ]; then list_backups; return 0; fi
  wanted=$1
  if [ ! -f "$wanted" ] && [ -f "$BACKUPS/$wanted" ]; then wanted=$BACKUPS/$wanted; fi
  [ -f "$wanted" ] || stop_here "There is no file $1, neither here ($PWD) nor in $BACKUPS"
  room_for $(($(size_kb) + 2 * $(du -Lk "$wanted" | cut -f 1))) || return 1
  no_leftovers
  mkdir "$PLACE/restoring" 2> /dev/null; chmod 700 "$PLACE/restoring"
  give() { cp "$wanted" "$EXCHANGE/restore.zip" && chown 1000:1000 "$EXCHANGE/restore.zip" && chmod 400 "$EXCHANGE/restore.zip"; }
  give || return 1
  program check /exchange/restore.zip > "$PLACE/said"; good=$?
  cat "$PLACE/said"
  if [ $good -ne 0 ]; then no_leftovers; say "This file can't be put back. Nothing was changed."; return 1; fi
  if ! choose_admin "$PLACE/said"; then no_leftovers; say "Nothing was changed."; return 1; fi

  # The backup of now comes before the question, so that the question promises only what is there. The program need not run for it.
  ran=""; if healthy; then ran=1; fi
  say "Making a backup of the state of now ..."
  first=""; if compose "$FOLDER" up -d --wait database 2> /dev/null && take_backup before-restore; then first=$LAST_BACKUP; fi
  if [ -n "$sure" ]; then
    if [ -z "$first" ]; then no_leftovers; say "No backup of the state of now can be made, so nothing was changed. Without --yes you are asked whether to go on all the same."; return 1; fi
  else
    if [ -n "$first" ]; then printf 'Everything in Sales Suite now is replaced by what is in this file. The state of now is kept in %s. Type YES to go on: ' "$first"
    else printf 'Everything in Sales Suite now is replaced by what is in this file. No backup of the state of now can be made: AFTER THIS IT IS GONE. Type YES to go on: '; fi
    read -r answer || answer=""
    if [ "$answer" != YES ]; then no_leftovers; if [ -n "$first" ]; then rm -f "$first"; fi; say "Nothing was changed."; return 1; fi
  fi
  # From here on it goes on when the window closes.
  trap '' HUP
  given=$(readlink -f "$wanted")
  # Out of the folder of the backups, where the daily one may take the oldest away.
  mv "$EXCHANGE/restore.zip" "$PLACE/restoring/restore.zip"; wanted=$PLACE/restoring/restore.zip
  # People may have gone on working while the question stood there, so the backup is made once more when nobody can.
  if keep_state restore && { [ -z "$first" ] || [ -z "$ran" ] || { take_backup before-restore && rm -f "$first"; }; } &&
    give && quietly program restore /exchange/restore.zip ${admin:+"--admin=$admin"} && compose "$FOLDER" up -d 2> /dev/null && wait_healthy; then
    finish; no_leftovers; drop_old "$given"
    say "Restored. The state before is in ${LAST_BACKUP:-no backup}"
    if nobody_claimed; then say "This backup has no team yet. The code for its first admin: sudo sales-suite claim-code"
    else say "Everybody signs in again at https://$(setting SITE), with the name, password and authenticator app they had when this backup was made. ${admin:-An admin} goes first: until ${admin:-an admin} has looked at the list of people that Sales Suite shows then, nobody else gets in."; fi
    case $given in "$BACKUPS"/*) ;; *) if [ -e "$given" ]; then say "The file holds all your customers' data. When all is well, delete it here: sudo rm \"$given\""; fi;; esac
    return 0
  fi
  no_leftovers
  say "Restoring didn't work. Going back to the state before ..."
  if [ ! -e "$STATE" ] || go_back failed; then back_again; else could_not_go_back; fi
  return 1
}

# ---------------------------------------------------------------- installing and updating

again() {
  tries=1
  until "$@"; do
    if [ "$tries" -ge "${TRIES:-5}" ]; then return 1; fi
    tries=$((tries + 1)); say "Trying again in 20 seconds"; sleep 20
  done
}
# shellcheck disable=SC2329 # called by "again"
get_new() {
  rm -rf "$NEW"
  git clone --quiet --depth 1 "$(git -C "$FOLDER" remote get-url origin)" "$NEW"
}
newest_docker() {
  apt-get -y -qq -o DPkg::Lock::Timeout=600 update > /dev/null 2>&1 || return 1
  apt-get -y -qq -o DPkg::Lock::Timeout=600 install --only-upgrade docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin > /dev/null 2>&1
}
newest_others() { compose "$1" pull --quiet database caddy 2> /dev/null || say "The newest corrections of the database and of Caddy could not be fetched now; the next update gets them."; }
version_of() { sed -n 's/^  "version": "\([^"]*\)".*/\1/p' "$1/package.json" 2> /dev/null | head -n 1; }

update() {
  # An update goes on when the window closes.
  trap '' HUP
  room_for 3145728 || return 1
  say "Getting the newest version ..."
  again get_new || { rm -rf "$NEW"; say "GitHub didn't answer. Nothing was changed."; return 1; }
  if [ "$(git -C "$NEW" rev-parse HEAD)" = "$(git -C "$FOLDER" rev-parse HEAD)" ] && healthy; then
    rm -rf "$NEW"
    if ! newest_docker; then say "Docker itself could not be brought up to date now; try again another day."; fi
    # A newer database or Caddy that doesn't fit has to give way to the one before, too.
    reached=""; if answers; then reached=1; fi
    drop_images
    if images_before "postgres:16 caddy:2-alpine"; then newest_others "$FOLDER"; fi
    if ! { compose "$FOLDER" up -d 2> /dev/null && wait_healthy && { [ -z "$reached" ] || answers_soon; }; }; then
      say "Sales Suite doesn't answer with the newest corrections of the database and of Caddy. Taking those of before ..."
      images_back; drop_images
      if compose "$FOLDER" up -d 2> /dev/null && wait_healthy && answers_soon; then say "It runs again as before."; else say "Sales Suite doesn't answer. Look at its log: sudo sales-suite log"; fi
      return 1
    fi
    drop_images
    say "This is the newest version already, and it runs: version $(version_of "$FOLDER")."
    return 0
  fi
  ran=""; if healthy; then ran=1; fi
  if ! newest_docker; then say "Docker itself could not be brought up to date now; this goes on without it."; fi
  # A newer Docker starts every container again.
  if [ -n "$ran" ]; then wait_healthy || { rm -rf "$NEW"; say "Sales Suite doesn't start again. Look at its log: sudo sales-suite log"; return 1; }; fi
  say "Building it. Everybody can go on working for now (this takes a few minutes) ..."
  if ! again docker build --quiet --pull -t "$NAME:new" "$NEW" > /dev/null; then rm -rf "$NEW"; say "The new version could not be built. Nothing was changed."; return 1; fi
  if healthy; then
    if ! take_backup before-update 3; then rm -rf "$NEW"; say "The backup before the update didn't work, so nothing was changed."; return 1; fi
  else
    say "Sales Suite isn't running, so no backup is made before the update. The state of now is kept until the new version works."
  fi
  say "Changing over. Sales Suite is away for a moment ..."
  if ! images_before; then rm -rf "$NEW"; drop_images; say "Nothing was changed: an image of the version of now is missing. Type: sudo sales-suite status"; return 1; fi
  if keep_state update && docker tag "$NAME:new" "$NAME:latest"; then
    docker rmi "$NAME:new" > /dev/null
    newest_others "$NEW"
    if compose "$NEW" up -d --remove-orphans 2> /dev/null && wait_healthy && answers_soon; then
      finish
      docker builder prune -f > /dev/null
      say "Updated and running: version $(version_of "$FOLDER")."
      return 0
    fi
  fi
  if [ "$(phase)" != kept ]; then
    # The new version was never started.
    say "Nothing was changed. Starting Sales Suite again ..."
    if [ -e "$STATE" ]; then go_back - || { could_not_go_back; return 1; }; else rm -rf "$NEW"; drop_images; fi
    back_again; return 1
  fi
  # Readable for root alone.
  rm -f "$LOG"; ( umask 077; docker logs --tail 500 "$NAME" > "$LOG" 2>&1 )
  say "The new version didn't start. Going back to the one before ..."
  # It ran and was well, and only nobody could reach it from here: somebody may have worked with it all the same.
  aside=failed; if maybe_used && was_well; then aside=$(newer_name); fi
  if ! go_back "$aside"; then could_not_go_back
  elif wait_healthy; then say "The version before runs again, with all its data. What the new one said is in $LOG"
  else say "The version before is in place again, with all its data, but it doesn't start either. Look at its log: sudo sales-suite log"; fi
  newer_data
  return 1
}

# The command itself, and the work that goes on by itself.
install_command() {
  cat > /usr/local/bin/$NAME.new << END
#!/bin/sh
# An update may have been cut off between two steps.
[ -d $FOLDER ] || mv $NEW $FOLDER
exec sh $FOLDER/aws/sales-suite.sh "\$@"
END
  chmod 755 /usr/local/bin/$NAME.new && mv /usr/local/bin/$NAME.new /usr/local/bin/$NAME
  if [ -e "$SETTINGS" ]; then install_timer; fi
}
install_timer() {
  cat > /etc/systemd/system/$NAME-check.service << END
[Unit]
Description=Looks after Sales Suite: goes along with a new address, and finishes an update that was cut off
After=docker.service network-online.target
Wants=network-online.target
[Service]
Type=oneshot
ExecStart=/usr/local/bin/$NAME check
END
  cat > /etc/systemd/system/$NAME-check.timer << END
[Unit]
Description=Looks after Sales Suite
[Timer]
OnBootSec=30s
OnUnitInactiveSec=5min
[Install]
WantedBy=timers.target
END
  systemctl daemon-reload && systemctl enable --quiet --now $NAME-check.timer
}

set_up() {
  zone=${TIME_ZONE:-UTC}
  mkdir -p "/etc/$NAME" "$DATA" "$EXCHANGE" "$BACKUPS" || return 1
  chmod 700 "/etc/$NAME" "$PLACE"
  # The user of the program inside its container. On an Ubuntu server of Lightsail the user "ubuntu" has the same number, so it
  # can copy the backups to another computer.
  chown 1000:1000 "$DATA" "$EXCHANGE" "$BACKUPS"; chmod 700 "$DATA" "$EXCHANGE" "$BACKUPS"
  if [ ! -e "$SETTINGS" ]; then
    if [ ! -e "/usr/share/zoneinfo/$zone" ]; then say "There is no time zone $zone; this server goes by UTC."; zone=UTC; fi
    put TZ "$zone" DATABASE_PASSWORD "$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')" ADDRESS_FROM server SITE "" CERTIFICATE_PROFILE shortlived || return 1
  fi
  # The server's own clock too, so that the restart at night for Ubuntu's corrections comes at night here.
  zone=$(setting TZ)
  if [ -n "$zone" ] && [ -e "/usr/share/zoneinfo/$zone" ]; then ln -sfn "/usr/share/zoneinfo/$zone" /etc/localtime; echo "$zone" > /etc/timezone; fi
  install_command || return 1

  TRIES=15
  if ! docker image inspect "$NAME" > /dev/null 2>&1; then
    say "Building the program (this takes a few minutes)"
    again docker build --quiet --pull -t "$NAME" "$FOLDER" > /dev/null || return 1
  fi
  follow_address
  if [ -z "$(setting SITE)" ]; then
    say "This server doesn't tell its own address. Type it, for example: sudo sales-suite address 203.0.113.10"
    return 1
  fi
  say "Starting"
  again compose "$FOLDER" up -d --quiet-pull && wait_healthy || return 1
  if wait_certificate 24; then say "READY: https://$(setting SITE)"; else no_certificate; fi
  say "On the server, type: sudo sales-suite claim-code"
}

claim_code() {
  if follow_address; then say "This server has a new address: $(setting SITE)"; fi
  compose "$FOLDER" up -d --quiet-pull 2> /dev/null
  say "Looking at https://$(setting SITE) ..."
  if ! wait_healthy; then say "Sales Suite doesn't start. Look at its log: sudo sales-suite log"; return 1; fi
  if ! wait_certificate 36; then no_certificate; return 1; fi
  code=$(docker exec "$NAME" node server/server.mjs claim-code); ended=$?
  if [ $ended -eq 0 ] && [ -n "$code" ]; then
    say ""
    say "Open this address in your browser:   https://$(setting SITE)"
    say "Type this code there:                $code"
    say ""
    say "The code makes you the first admin of your team. Give it to nobody."
    return 0
  fi
  if [ $ended -eq 3 ]; then
    say "Your team has an admin already, so there is no code. Sign in at https://$(setting SITE)"
    say "For an admin who can't sign in any more: sudo sales-suite reset-admin"
  else say "The program gave no code. Look at its log: sudo sales-suite log"; fi
  return 1
}

# The program writes an address that lets the admin choose a new password and set up a new authenticator app.
reset_admin() {
  if program reset-admin "$@"; then return 0; fi
  if [ $# -eq 0 ]; then say "With more than one admin, type the sign-in name too: sudo sales-suite reset-admin <sign-in name>"; fi
  return 1
}

status() {
  bad=0
  say "Sales Suite $(version_of "$FOLDER") at https://$(setting SITE)"
  # For some seconds after a start Docker hasn't asked the program yet.
  for _ in $(seq 20); do
    [ "$(docker inspect -f '{{.State.Running}} {{.State.Health.Status}}' "$NAME" 2> /dev/null)" = "true starting" ] || break
    sleep 2
  done
  if healthy; then say "  The program runs."; else say "  THE PROGRAM DOESN'T RUN. Look at its log: sudo sales-suite log"; bad=1; fi
  if answers strict; then
    say "  HTTPS works. The certificate is good until $(echo | openssl s_client -connect 127.0.0.1:443 -servername "$(setting SITE)" 2> /dev/null | openssl x509 -noout -enddate 2> /dev/null | cut -d = -f 2) and is renewed by itself."
  else say "  HTTPS DOESN'T WORK."; no_certificate; bad=1; fi
  if nobody_claimed; then say "  NOBODY IS THE ADMIN YET. The code for the first one: sudo sales-suite claim-code"; fi
  newest=$(newest_backup)
  if [ -z "$newest" ]; then say "  There is no backup yet. The first one comes by itself within a day."
  elif [ -n "$(find "$BACKUPS/$newest" -mtime -2)" ]; then say "  The newest backup: $newest"
  else say "  THE NEWEST BACKUP IS OLD: $newest. Try one now: sudo sales-suite backup"; bad=1; fi
  say "  Free on the disk: $(($(free_kb) / 1048576)) GB"
  if [ "$(free_kb)" -lt 5242880 ]; then say "  THE DISK IS NEARLY FULL. Take a larger plan at AWS (make a snapshot, and a new server from it)."; bad=1; fi
  newer_data
  if [ -e "$STATE" ]; then say "  AN UPDATE OR A RESTORE WAS CUT OFF. This server finishes it by itself in a few minutes."; bad=1; fi
  if [ -e /run/reboot-required ]; then say "  Ubuntu restarts tonight at 04:30 for its own corrections."; fi
  return $bad
}

check() {
  # As long as a way back isn't at its end, nothing else may start the program.
  if ! recover && [ -e "$STATE" ]; then link_latest; return 1; fi
  if follow_address; then say "This server has a new address: $(setting SITE)"; compose "$FOLDER" up -d 2> /dev/null; fi
  link_latest
}

# ---------------------------------------------------------------- one at a time

# lock [seconds]: waits for whoever changes something now.
lock() {
  [ -z "${SALES_SUITE_LOCKED:-}" ] || return 0
  exec 9> "$LOCK"
  if flock -n 9; then return 0; fi
  [ "${1:-}" != 0 ] || exit 0
  say "Sales Suite is being set up or changed right now. This waits until that is done ..."
  flock -w "${1:-3600}" 9 || stop_here "It is still busy. Try again later."
}
ready() {
  if [ ! -e "$SETTINGS" ] || ! docker image inspect "$NAME" > /dev/null 2>&1; then
    stop_here "This server isn't set up completely. Type: sudo sh $FOLDER/aws/team-launch.sh   (it goes on where it stopped; its first log is /var/log/cloud-init-output.log)"
  fi
}

main() {
  what=${1:-help}; [ $# -eq 0 ] || shift
  case $what in help|--help|-h) usage; exit 0;; esac
  [ "$(id -u)" -eq 0 ] || stop_here "Put sudo in front: sudo sales-suite $what"
  case $what in
    install) install_command; exit;;
    set-up) lock; set_up; exit;;
    # What only looks doesn't wait.
    status) ready; status; exit;;
    log) ready; compose "$FOLDER" logs --tail "${1:-200}"; exit;;
    check) ready; lock 0; check; exit;;
    claim-code|address|backup|restore|update|reset-admin) ;;
    *) usage; exit 2;;
  esac
  lock; ready
  # Another change would take the copy away that a way back still needs, and what was put aside has to be read first.
  recover || { say "Your line was not carried out: sudo sales-suite $what. Type it again when you have read this."; exit 1; }
  newer_data
  case $what in
    claim-code) claim_code;;
    address) address "$@";;
    backup) backup;;
    restore) restore "$@";;
    update) update;;
    reset-admin) reset_admin "$@";;
  esac
  exit
}

main "$@"
