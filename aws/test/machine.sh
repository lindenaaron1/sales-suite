#!/bin/bash
# A server like the small one of TEAM-GUIDE-AWS.md (Ubuntu 24.04, 2 GB of memory, 2 processors) in a container, for trying the
# team server on any computer with Docker. Everything in it, Docker too, is its own; nothing of this computer is changed.
#   bash aws/test/machine.sh             everything, about two hours; at the end the machine is taken away
#   bash aws/test/machine.sh <phase>...  only these, in a machine that stays: new, a phase of team.sh, outside, restart, clean
# "outside" is a stranger: another container, which reaches the machine over the network alone.
# What is tried is the last commit. The faults are counted at the end.
set -uo pipefail
# Git on Windows would change the paths.
export MSYS_NO_PATHCONV=1

HERE=$(cd "$(dirname "$0")/../.." && { pwd -W 2> /dev/null || pwd; })
M=${MACHINE:-sales-suite-machine}
STRANGER=203.0.113.20
FAULTS=0

clean() {
  docker rm -f "$M" "$M-stranger" > /dev/null 2>&1
  docker volume rm "$M-docker" "$M-containerd" "$M-people" > /dev/null 2>&1
  docker network rm "$M" > /dev/null 2>&1
  docker rmi "$M" > /dev/null 2>&1
  return 0
}
new() {
  clean
  docker build --quiet -t "$M" - > /dev/null << 'END' || return 1
FROM ubuntu:24.04
RUN apt-get -qq update && DEBIAN_FRONTEND=noninteractive apt-get -y -qq install systemd systemd-sysv openssh-server iproute2 sudo && systemctl enable ssh
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
END
  docker network create --subnet 203.0.113.0/24 "$M" > /dev/null || return 1
  docker run -d --privileged --cgroupns private --memory 2g --memory-swap 4g --cpus "${CPUS:-2}" --name "$M" --hostname server --network "$M" --ip 203.0.113.10 \
    -v "$M-docker:/var/lib/docker" -v "$M-containerd:/var/lib/containerd" -v "$M-people:/srv/try/people" -v "$HERE:/src:ro" "$M" > /dev/null || return 1
  up
}
up() {
  for _ in $(seq 60); do
    case $(docker exec "$M" systemctl is-system-running 2> /dev/null) in running|degraded) return 0;; esac
    sleep 1
  done
  echo "The machine doesn't start"; return 1
}
restart() { docker restart -t 90 "$M" > /dev/null && up; }
outside() {
  local login=casey bad=0
  if docker exec "$M" test -e /srv/try/office.truth; then login=dana; fi
  docker rm -f "$M-stranger" > /dev/null 2>&1
  docker run -d --name "$M-stranger" --network "$M" --ip "$STRANGER" -v "$M-people:/people" -e NODE_EXTRA_CA_CERTS=/people/pebble.crt node:24-slim sleep infinity > /dev/null || return 1
  docker exec "$M-stranger" node /people/people.mjs ports 203.0.113.10 22 80 443 || bad=1
  docker exec "$M-stranger" node /people/people.mjs stranger https://203.0.113.10 /people/API.md sign-in || bad=1
  docker exec "$M-stranger" node /people/people.mjs visitor https://203.0.113.10 "$STRANGER" "$login" || bad=1
  docker rm -f "$M-stranger" > /dev/null
  return $bad
}

all=""
if [ $# -eq 0 ]; then all=1; set -- new prepare launch outside address move backups updates restart restarted outside renewal daily rest; fi
for phase in "$@"; do
  echo "== $phase $(date +%H:%M:%S)"
  case $phase in
    new|restart|clean|outside) "$phase";;
    # A container can't have swap memory of its own: Docker gives it some.
    *) docker exec -e NO_SWAP=1 "$M" bash /src/aws/test/team.sh "$phase";;
  esac || { FAULTS=$((FAULTS + 1)); echo "== $phase has faults"; if [ "$phase" = new ]; then break; fi; }
done
if [ -n "$all" ] && [ -z "${KEEP:-}" ]; then clean; fi
echo "== $FAULTS phases with faults"
[ "$FAULTS" -eq 0 ]
