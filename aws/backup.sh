#!/bin/sh
# Run on the server of one person: makes a backup of everything now, or puts one back. Sales Suite also makes one every day by itself.
#   sudo sh /opt/sales-suite/aws/backup.sh
#   sudo sh /opt/sales-suite/aws/backup.sh restore          shows the backups
#   sudo sh /opt/sales-suite/aws/backup.sh restore <file>   puts that one back
set -u

NAME=sales-suite
FOLDER=${FOLDER:-/opt/$NAME}
BACKUPS=${BACKUPS:-/var/backups/$NAME}
MINE=$NAME-by-hand.zip
BEFORE=$NAME-before-restore
COPY=.restoring.zip
# The same one as in update.sh.
LOCK=${LOCK:-/run/lock/$NAME}
WAIT_SECONDS=${WAIT_SECONDS:-900}

say() { echo "$*"; }
running() { [ "$(docker inspect -f '{{.State.Running}}' "$NAME" 2> /dev/null)" = true ]; }
in_program() { docker exec "$NAME" node server/server.mjs "$@" < /dev/null; }
# Also while the program is stopped. The database must run.
beside_program() { docker compose run --rm --no-deps -T "$NAME" node server/server.mjs "$@" < /dev/null; }
healthy() { curl -fs -m 5 http://127.0.0.1:4620/api/health > /dev/null 2>&1; }
start() {
  docker compose up -d > /dev/null 2>&1
  end=$(($(date +%s) + WAIT_SECONDS))
  until healthy; do [ "$(date +%s)" -lt "$end" ] || return 1; sleep 3; done
}
# A restore that was cut off goes on in a container of its own, and would write into the data under our hands. The program itself puts
# what it left in order at its next start.
no_helpers() {
  for left in $(docker ps -aq --filter "label=com.docker.compose.project=$NAME" --filter label=com.docker.compose.oneoff=True); do docker rm -f "$left" > /dev/null; done
}

# Holds the lock to the end of this run.
alone() {
  exec 9> "$LOCK"
  if ! flock -n 9; then say "An update or a restore is at work already, perhaps from a window that was closed. It ends by itself. Look again in half an hour."; exit 1; fi
}
not_starting() { say "Sales Suite doesn't start. Look at its log: sudo docker compose -f $FOLDER/compose.yaml logs"; }
# The copy of the file is only there while a restore is at work, and that one would hold the lock.
mend() {
  [ -e "$BACKUPS/$COPY" ] || return 0
  say "The last restore was cut off. Your data is whole: the one of before or the one of the backup. Starting Sales Suite ..."
  no_helpers
  if ! start; then not_starting; return 1; fi
  rm -f "$BACKUPS/$COPY"
}

backup() {
  alone
  cd "$FOLDER" || return 1
  mend || return 1
  if ! running; then say "Sales Suite isn't running. Start it first: sudo docker compose -f $FOLDER/compose.yaml up -d"; return 1; fi
  if ! in_program backup "/backups/$MINE" --replace; then say "No backup was made. The older ones are untouched."; return 1; fi
  say "On this server the file is $BACKUPS/$MINE"
  say "To copy it to your own computer, type this there in Command Prompt or Terminal, with your key file and static IP:"
  say "  scp -i \"<key file>\" ubuntu@<static IP>:$BACKUPS/$MINE ."
}

list() {
  say "The backups on this server, the newest last:"
  # shellcheck disable=SC2012 # the names are the program's own
  (cd "$BACKUPS" && ls -1tr ./*.zip 2> /dev/null) | sed 's,^\./,  ,'
  say "Put one back: sudo sh $FOLDER/aws/backup.sh restore <file>"
}

# Keeps the state of now under a name of its own. KEPT says where.
keep_present() {
  KEPT=""
  docker compose up -d --wait database > /dev/null 2>&1 || return 1
  name=$BEFORE-$(date +%Y-%m-%d-%H%M%S).zip
  while [ -e "$BACKUPS/$name" ]; do sleep 1; name=$BEFORE-$(date +%Y-%m-%d-%H%M%S).zip; done
  if { if healthy; then in_program backup "/backups/$name"; else beside_program backup "/backups/$name"; fi; } > /dev/null && [ -s "$BACKUPS/$name" ]; then KEPT=$BACKUPS/$name; return 0; fi
  rm -f "$BACKUPS/$name"; return 1
}
restore() {
  file=$1
  if [ ! -f "$file" ] && [ -f "$BACKUPS/$file" ]; then file=$BACKUPS/$file; fi
  if [ ! -f "$file" ]; then say "There is no file $1, neither here nor in $BACKUPS"; return 1; fi
  file=$(cd "$(dirname "$file")" && pwd)/$(basename "$file")
  alone
  cd "$FOLDER" || return 1
  mend || say "The restore goes on all the same."
  no_helpers
  # A copy, because the program can't reach a file outside its folder, and a daily backup may take the oldest away.
  trap 'rm -f "$BACKUPS/$COPY"' EXIT; trap 'exit 1' HUP INT TERM
  cp "$file" "$BACKUPS/$COPY" && chown 1000:1000 "$BACKUPS/$COPY" && chmod 600 "$BACKUPS/$COPY" || return 1
  if ! beside_program check "/backups/$COPY"; then say "This file can't be put back. Nothing was changed."; return 1; fi

  # The backup of now comes before the question, so that the question promises only what is there. The program need not run for it.
  ran=""; if healthy; then ran=1; fi
  say "Making a backup of the state of now ..."
  first=""; if keep_present; then first=$KEPT; fi
  if [ -n "$first" ]; then printf 'Everything in Sales Suite now is replaced by what is in this file. The state of now is kept in %s. Type YES to go on: ' "$first"
  else printf 'Everything in Sales Suite now is replaced by what is in this file. No backup of the state of now can be made: AFTER THIS IT IS GONE. Type YES to go on: '; fi
  read -r answer || answer=""
  if [ "$answer" != YES ]; then if [ -n "$first" ]; then rm -f "$first"; fi; say "Nothing was changed."; return 1; fi
  # From here on it goes on, also when the window closes.
  trap '' HUP INT
  docker compose stop "$NAME" > /dev/null 2>&1
  # Somebody may have gone on working while the question stood there, so the backup is made once more when nobody can.
  if [ -n "$first" ] && [ -n "$ran" ]; then
    if ! keep_present; then
      if ! start; then not_starting; fi
      say "The backup of the present state didn't work, so nothing was changed."; return 1
    fi
    rm -f "$first"
  fi
  code=1; if beside_program restore "/backups/$COPY"; then code=0; fi
  no_helpers
  if ! start; then not_starting; return 1; fi
  if [ $code -eq 0 ]; then
    # What was there before a restore may be in no other file. So these go by their age and never by their number, only when a restore
    # has worked, and never the file that was just put back.
    find "$BACKUPS" -maxdepth 1 -type f -name "$BEFORE-*.zip" -mmin +20160 ! -samefile "$file" -delete 2> /dev/null
    say "Sales Suite runs again, with the data of the backup.${KEPT:+ The state before is in $KEPT}"
  else say "Sales Suite runs again, with the data it had."; fi
  return $code
}

if [ "$(id -u)" -ne 0 ]; then echo "Put sudo in front: sudo sh $FOLDER/aws/backup.sh"; exit 1; fi
if [ -e /etc/$NAME ]; then say "This server runs Sales Suite for a team. Type: sudo $NAME backup"; exit 1; fi
case "${1:-}" in
  "") backup;;
  restore) if [ $# -ge 2 ]; then restore "$2"; else list; fi;;
  *) say "Use one of these: backup.sh, backup.sh restore, backup.sh restore <file>"; exit 2;;
esac
exit $?
