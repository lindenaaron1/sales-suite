#!/bin/sh
# Run on the server: gets the newest version of Sales Suite and restarts it. Your data stays.
#   sudo sh /opt/sales-suite/aws/update.sh
# When the new version doesn't start, the one before comes back, with the data as it was.
# Only the database is copied and put back, not the files in the volume "data": no version so far changes a file there at an update.
# One that does has to be copied along here, as aws/sales-suite.sh does.
# Everything is in functions, and the last line starts them and never comes back, because the newer version replaces this file.
set -u

NAME=sales-suite
DATABASE=sales
PORT=4620
FOLDER=${FOLDER:-/opt/$NAME}
LOG=${LOG:-/var/log/$NAME-update.log}
BACKUPS=${BACKUPS:-/var/backups/$NAME}
# The same one as in backup.sh.
LOCK=${LOCK:-/run/lock/$NAME}
# How long the program may take to start, with all the changes a new version makes to the database.
WAIT_SECONDS=${WAIT_SECONDS:-1800}
export HOME="${HOME:-/root}" DEBIAN_FRONTEND=noninteractive

say() { echo "$*"; }
healthy() { curl -fs -m 5 "http://127.0.0.1:$PORT/api/health" > /dev/null 2>&1; }
starts() { docker inspect -f '{{.RestartCount}}' "$NAME" 2> /dev/null || echo 0; }
wait_healthy() {
  end=$(($(date +%s) + WAIT_SECONDS)); most=$(($(starts) + 5))
  until healthy; do
    # It ends again and again: waiting longer changes nothing.
    if [ "$(starts)" -ge "$most" ] || [ "$(date +%s)" -ge "$end" ]; then return 1; fi
    sleep 3
  done
}
sql() { docker compose exec -T database psql -v ON_ERROR_STOP=1 -qAtX -U "$DATABASE" -d postgres -c "$1" < /dev/null; }
# The copy of the file that aws/backup.sh puts back is only there while it is at work, and that would hold the lock.
mend() {
  [ -e "$BACKUPS/.restoring.zip" ] || return 0
  # "recover" knows which version may start.
  if git rev-parse -q --verify "$MARK" > /dev/null; then rm -f "$BACKUPS/.restoring.zip"; return 0; fi
  say "The last restore was cut off. Your data is whole: the one of before or the one of the backup. Starting Sales Suite ..."
  docker compose up -d > /dev/null 2>&1
  if wait_healthy; then rm -f "$BACKUPS/.restoring.zip"; else say "It doesn't start."; fi
}
# A restore that was cut off goes on in a container of its own, and would write into the data under our hands. The program itself puts
# what it left in order at its next start.
no_helpers() {
  for left in $(docker ps -aq --filter "label=com.docker.compose.project=$NAME" --filter label=com.docker.compose.oneoff=True); do docker rm -f "$left" > /dev/null; done
}

# The new program, and the data a second time.
room() {
  size=$(sql "SELECT pg_database_size('$DATABASE') / 1024") || size=0
  free=$(df -Pk "$FOLDER" | awk 'NR == 2 { print $4 }')
  need=$((${size:-0} + 4194304))
  if [ "$free" -lt "$need" ]; then
    say "The disk is too full for an update: it needs $((need / 1048576)) GB, and $((free / 1048576)) GB are free. Nothing was changed."
    return 1
  fi
}
newest_docker() {
  apt-get -y -qq -o DPkg::Lock::Timeout=600 update > /dev/null 2>&1 &&
    apt-get -y -qq -o DPkg::Lock::Timeout=600 install --only-upgrade docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin > /dev/null 2>&1
}
database_corrections() { docker compose pull --quiet database || say "The newest corrections of the database could not be fetched now; the next update gets them."; }
drop_kept() { sql "DROP DATABASE IF EXISTS ${DATABASE}_before WITH (FORCE)" && sql "DROP DATABASE IF EXISTS ${DATABASE}_failed WITH (FORCE)"; }
nobody_reads() { sql "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = '$DATABASE'" > /dev/null; }
keep_data() { drop_kept && nobody_reads && sql "CREATE DATABASE ${DATABASE}_before TEMPLATE $DATABASE STRATEGY FILE_COPY" && sync; }
# Both names change in one step, so a power cut never leaves the server without its data.
# data_back <the name the data of now gets>
data_back() { nobody_reads && sql "ALTER DATABASE $DATABASE RENAME TO $1; ALTER DATABASE ${DATABASE}_before RENAME TO $DATABASE"; }
copies() { sql "SELECT count(*) FROM pg_database WHERE datname = '${DATABASE}_before'"; }
# These marks stay until an update has ended, so that the next run can finish it or take it back. The first names the version before. The
# second says that going back has begun: then the new version must not start again, for the data may be the old one already.
MARK=refs/update/before
BACK=refs/update/back
begin() { git update-ref -d "$BACK"; docker tag "$NAME:latest" "$NAME:before" && git update-ref "$MARK" "$OLD" && sync; }
tidy() { git update-ref -d "$MARK"; git update-ref -d "$BACK"; docker rmi "$NAME:before" > /dev/null 2>&1; drop_kept; }
program_back() { git reset --quiet --hard "$OLD" && docker tag "$NAME:before" "$NAME:latest"; }

# "tried" says that the new version was started.
change_over() {
  tried=""
  docker compose stop "$NAME" > /dev/null 2>&1 &&
    docker compose up -d --wait database > /dev/null 2>&1 &&
    { keep_data || { say "The data could not be copied. Perhaps the disk is full."; false; }; } &&
    tried=1 &&
    docker compose up -d > /dev/null 2>&1 &&
    wait_healthy
}
# go_back <the name the data of now gets>
go_back() {
  git update-ref "$BACK" "$OLD" && sync || return 1
  docker compose stop "$NAME" > /dev/null 2>&1
  docker compose up -d --wait database > /dev/null 2>&1 || return 1
  copy=$(copies) || return 1
  if [ "$copy" = 1 ]; then data_back "$1" || return 1; fi
  program_back && docker compose up -d > /dev/null 2>&1
}
no_database() { say "The database doesn't answer, so nothing was changed. The log: sudo docker compose -f $FOLDER/compose.yaml logs database"; }
# Data that somebody may have worked with after an update is never deleted here, only put aside. This is said at the end of every run, so
# that a run that was cut off, or a window that was closed, hides nothing.
newer_data() {
  at="sudo docker compose -f $FOLDER/compose.yaml"
  for newer in $(timeout 60 docker compose exec -T database psql -qAtX -U "$DATABASE" -d postgres -c "SELECT datname FROM pg_database WHERE datname LIKE '${DATABASE}\\_newer\\_%' ORDER BY 1" < /dev/null 2> /dev/null); do
    say "The data from after an update that was taken back is kept too, in the database $newer. If you had already worked with the newer version, your work is in there."
    say "To use it in place of the data of now, which then gets the name ${DATABASE}_older_${newer##*_}, type these three lines:"
    say "  $at stop $NAME"
    say "  $at exec database psql -U $DATABASE -d postgres -c \"ALTER DATABASE $DATABASE RENAME TO ${DATABASE}_older_${newer##*_}; ALTER DATABASE $newer RENAME TO $DATABASE\""
    say "  sudo sh $FOLDER/aws/update.sh"
    say "This is said each time until that database is gone. When you have looked and miss nothing, this deletes it: $at exec database dropdb -U $DATABASE $newer"
  done
}

no_way_back() { say "Going back didn't work either. Your data is still in the database, and the daily backups are in /var/backups/$NAME. The log: sudo docker compose -f $FOLDER/compose.yaml logs"; }

# What was there when an update was cut off starts again, whichever version it is.
start_there() {
  if docker inspect "$NAME" > /dev/null 2>&1; then docker start "$NAME" > /dev/null 2>&1; return; fi
  if [ "$copy" = 0 ]; then program_back || return 1; fi
  docker compose up -d > /dev/null 2>&1
}
# Docker keeps the last looks at the health of a program, also of one that is stopped.
was_well() { docker inspect -f '{{range .State.Health.Log}}{{.ExitCode}} {{end}}' "$NAME" 2> /dev/null | grep -qw 0; }
old_there() { there=$(docker inspect -f '{{.Image}}' "$NAME" 2> /dev/null) && [ "$there" = "$(docker image inspect -f '{{.Id}}' "$NAME:before" 2> /dev/null)" ]; }
# After an update that was cut off, minutes or weeks ago. The data of now may hold new work, so the copy takes its place only when the
# new version never was well.
recover() {
  OLD=$(git rev-parse -q --verify "$MARK") || return 0
  say "The last update was cut off. Looking whether the program is well ..."
  docker compose up -d --wait database > /dev/null 2>&1
  copy=$(copies) || { no_database; return 1; }
  going_back=""; if git rev-parse -q --verify "$BACK" > /dev/null; then going_back=1; fi
  worked=""; if was_well; then worked=1; fi
  if healthy || { [ -z "$going_back" ] && start_there && wait_healthy; }; then
    was_old=""; if old_there; then was_old=1; program_back || return 1; fi
    tidy
    if [ -z "$going_back" ] || [ -z "$was_old" ]; then return 0; fi
    # Only the end of the way back was missing.
    say "The version before runs again, with the data from just before that update. To try the update again, type the same line again."
    return 1
  fi
  if [ -z "$going_back" ] && { [ "$copy" = 0 ] || { [ -n "$worked" ] && ! old_there; }; }; then
    # The change hadn't begun, or the new version worked after it: the data stays as it is. A newer version may start again.
    if old_there; then program_back || return 1; fi
    say "The program doesn't start. Its data stays as it is."
    tidy; return 0
  fi
  say "It doesn't start. Going back to the version before that update ..."
  go_back "${DATABASE}_newer_$(date +%Y%m%d%H%M%S)" || { no_way_back; return 1; }
  tidy
  if wait_healthy; then say "The version before runs again, with the data from just before that update."
  else say "The version before is in place again, with the data from just before that update, but it doesn't start either. The log: sudo docker compose -f $FOLDER/compose.yaml logs"; fi
  say "Nothing was updated now. To try the update again, type the same line again."
  return 1
}

update() {
  # An update goes on when the window closes. So another one may be typed while the first is still at work.
  trap '' HUP
  exec 9> "$LOCK"
  if ! flock -n 9; then say "An update or a restore is at work already, perhaps from a window that was closed. It ends by itself. Look again in half an hour."; exit 1; fi
  cd "$FOLDER" || exit 1
  no_helpers; mend
  recover || return 1
  OLD=$(git rev-parse HEAD) || return 1
  say "Getting the newest version ..."
  if ! git fetch --quiet --depth 1 origin main; then say "GitHub didn't answer. Nothing was changed."; return 1; fi
  if [ "$(git rev-parse FETCH_HEAD)" = "$OLD" ] && healthy; then
    if ! newest_docker; then say "Docker itself could not be brought up to date now; try again another day."; fi
    database_corrections
    { docker compose up -d > /dev/null 2>&1 && wait_healthy; } || { say "The program doesn't start again. Look at its log: sudo docker compose -f $FOLDER/compose.yaml logs"; return 1; }
    docker image prune -f > /dev/null
    say "This is the newest version already, and it runs."
    return 0
  fi
  # From here on a copy of the data is the one of this update. An old one would also take the room.
  docker compose up -d --wait database > /dev/null 2>&1
  drop_kept 2> /dev/null || { no_database; return 1; }
  room || return 1
  ran=""; if healthy; then ran=1; fi
  if ! newest_docker; then say "Docker itself could not be brought up to date now; this goes on without it."; fi
  # A newer Docker starts every container again.
  if [ -n "$ran" ]; then wait_healthy || { say "The program doesn't start again. Look at its log: sudo docker compose -f $FOLDER/compose.yaml logs"; return 1; }; fi

  say "Building it. You can go on working for now (this takes a few minutes) ..."
  begin || return 1
  git reset --quiet --hard FETCH_HEAD || return 1
  if ! docker compose build --quiet --pull; then
    program_back; tidy
    say "The new version could not be built. Nothing was changed."
    return 1
  fi
  # The newest corrections of the database, too.
  database_corrections

  say "Changing over. The program is away for a while ..."
  # Ctrl+C now only means: go back.
  trap '' INT
  if change_over; then
    tidy
    docker image prune -f > /dev/null; docker builder prune -f > /dev/null
    say "Updated and running."
    return 0
  fi
  if [ -n "$tried" ]; then
    # Readable for root alone.
    rm -f "$LOG"; ( umask 077; docker logs --tail 500 "$NAME" > "$LOG" 2>&1 )
    say "The new version didn't start. Going back to the one before ..."
  fi
  if go_back "${DATABASE}_failed"; then
    # The new version never was well, so nobody worked with it.
    tidy
    wait_healthy || { no_way_back; return 1; }
    if [ -n "$tried" ]; then say "The version before runs again, with all its data. What the new one said is in $LOG"; else say "Nothing was changed. The version before runs again, with all its data."; fi
  else
    no_way_back
  fi
  return 1
}

if [ "$(id -u)" -ne 0 ]; then echo "Run this with sudo: sudo sh $FOLDER/aws/update.sh"; exit 1; fi
# A server for a team has its own way, with a backup before it.
if [ -e /etc/$NAME ]; then exec $NAME update; fi
update; ended=$?; newer_data; exit $ended
