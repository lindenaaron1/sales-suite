#!/bin/bash
# Mac: opens a safe tunnel (SSH) to Sales Suite on your own AWS server, and then your browser.
# The first time, macOS may refuse to open this file, because it came from the internet: see AWS-GUIDE.md.
NAME=sales-suite
TITLE="Sales Suite"
PORT=4620
SAVED="$HOME/.$NAME-server"
KNOWN="$HOME/.$NAME-known-hosts"
SSH_PORT=${SSH_PORT:-22}

stop() { echo; echo "$1"; echo; [ -n "$NO_WAIT" ] || read -r -p "Press Enter to close."; exit 1; }
good_address() { case "$1" in ''|-*|*[!A-Za-z0-9.:-]*) return 1;; esac; }
ready() {
  for HOST in 127.0.0.1 localhost; do
    if curl -fs -m 5 --noproxy '*' "http://$HOST:$PORT/api/health" 2> /dev/null | grep -q "\"app\":\"$NAME\""; then return 0; fi
  done
  return 1
}

if nc -z 127.0.0.1 "$PORT" 2> /dev/null || nc -z ::1 "$PORT" 2> /dev/null; then
  if ready; then stop "$TITLE already answers on this computer: open http://localhost:$PORT in your browser. If that is not the one on your server, close it first (the program itself, or another window like this one)."; fi
  stop "Another program on this computer uses the address $TITLE needs (port $PORT). Close it, then start this again."
fi

ADDRESS=""; KEY=""
if [ -f "$SAVED" ]; then { read -r ADDRESS; read -r KEY; } < "$SAVED"; fi
if ! good_address "$ADDRESS" || [ ! -f "$KEY" ]; then
  read -r -p "The address of your server (for example 203.0.113.10): " ADDRESS
  good_address "$ADDRESS" || stop "That is not an address. Start again and type it as AWS shows it."
  read -r -p "The key file (drag it into this window, then press Enter): " KEY
  KEY=$(printf '%s' "$KEY" | sed -e "s/^[ '\"]*//" -e "s/[ '\"]*$//" -e 's/\\\(.\)/\1/g')
  # shellcheck disable=SC2088 # typed by hand, so nobody has turned the ~ into a folder yet
  case "$KEY" in "~/"*) KEY="$HOME/${KEY#??}";; esac
  [ -f "$KEY" ] || stop "There is no key file at: $KEY"
  case "$KEY" in /*) ;; *) KEY="$PWD/$KEY";; esac
  head -1 "$KEY" | grep -q 'PRIVATE KEY' || stop "That is not a key file. The one from AWS ends in .pem."
  case "$KEY" in *%*) stop "The folder or name of the key file has a % sign in it, which SSH cannot use. Copy the key file to another folder and start this again.";; esac
fi
chmod 600 "$KEY"

LOG=$(mktemp)
TUNNEL=""
trap '[ -z "$TUNNEL" ] || kill $TUNNEL 2> /dev/null; rm -f "$LOG"' EXIT
trap 'exit 1' HUP INT TERM

while :; do
  echo "Connecting to $ADDRESS ..."
  ssh -N -L "localhost:$PORT:127.0.0.1:$PORT" -p "$SSH_PORT" -i "$KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o ExitOnForwardFailure=yes -o GatewayPorts=no -o ConnectTimeout=15 -o ServerAliveInterval=30 -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$KNOWN" "ubuntu@$ADDRESS" 2> "$LOG" &
  TUNNEL=$!
  OPENED=""; TOLD=0; BEGAN=$SECONDS
  while kill -0 $TUNNEL 2> /dev/null; do
    if [ -z "$OPENED" ]; then
      if ready; then
        OPENED=1
        printf '%s\n%s\n' "$ADDRESS" "$KEY" > "$SAVED"
        echo "Connected. $TITLE opens in your browser: http://localhost:$PORT"
        echo "Leave this window open while you use it. Close it to disconnect."
        [ -n "$NO_BROWSER" ] || open "http://localhost:$PORT"
      elif [ $TOLD -eq 0 ] && [ $((SECONDS - BEGAN)) -gt 25 ]; then
        TOLD=1; echo "The server answers, but $TITLE isn't ready yet. A new server needs ten minutes or more. Still trying ..."
      elif [ $TOLD -eq 1 ] && [ $((SECONDS - BEGAN)) -gt 1500 ]; then
        TOLD=2; echo "This takes too long. Open the server's page at AWS, choose Connect using SSH, and paste this line (the clipboard icon, Command+V into its box, a right-click on the black window, Enter): sudo sh /opt/$NAME/aws/launch.sh"
        echo "If it says there is no such file, delete the server and make it again. Its log is /var/log/cloud-init-output.log"
      fi
    fi
    sleep 1
  done
  TUNNEL=""

  if [ -n "$OPENED" ]; then stop "The connection ended. Start this again to reconnect."; fi
  if grep -Eqi 'permission denied \(publickey|invalid format|error in libcrypto' "$LOG"; then rm -f "$SAVED"; stop "The server didn't accept this key file. Start again and choose the key you downloaded for this server."; fi
  if grep -Eqi 'identification has changed' "$LOG"; then
    echo; echo "This address belongs to another server than before."
    read -r -p "Type YES if you made a new server. Otherwise press Enter to stop: " ANSWER
    [ "$ANSWER" = YES ] || stop "Stopped. Look at the address of your server at AWS."
    rm -f "$KNOWN"; continue
  fi
  echo; echo "The server didn't answer. Check that it is running, and that the SSH rule on its Networking tab holds your present internet address, the short kind (search the web for: what is my IPv4)."
  tail -1 "$LOG"
  read -r -p "If the address of the server changed, type the new one. Otherwise press Enter to stop: " ANSWER
  [ -n "$ANSWER" ] || exit 1
  good_address "$ANSWER" || stop "That is not an address. Start again and type it as AWS shows it."
  ADDRESS=$ANSWER
done
