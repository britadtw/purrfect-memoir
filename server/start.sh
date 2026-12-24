#!/bin/sh
# Starts the site as the ordinary "node" user. The container itself starts as root only to hand over
# files that earlier versions wrote as root; if that fails the start fails, and the deploy rolls back.
set -e
if [ "$(id -u)" = 0 ]; then
  mkdir -p "$DATA_DIR"
  find "$DATA_DIR" ! -user node -exec chown node:node {} +
  exec setpriv --reuid=node --regid=node --init-groups --no-new-privs "$@"
fi
exec "$@"
