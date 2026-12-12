set -euo pipefail
home=${PAYASYOUASK_HOME:-$HOME/payasyouask}
name=$1
set -a; . "$home/env/fnn.env"; set +a
cd "$home/$name"
exec env RUST_LOG="${RUST_LOG:-info}" "$home/bin/fnn" -c config.yml -d .
