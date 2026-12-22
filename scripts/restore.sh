#!/bin/sh
# Восстановление копии. По умолчанию — в отдельную базу <имя>_restore (проверка копии),
# рабочая база не затрагивается. Использование: sh scripts/restore.sh <файл> [целевая_база]
set -eu
FILE="${1:?укажите файл копии}"
URI="${MONGODB_URI:-mongodb://127.0.0.1:27017}"
DB="${MONGODB_DB:-mutual_visits}"
TARGET="${2:-${DB}_restore}"
mongorestore --quiet --uri="$URI" --gzip --archive="$FILE" \
  --nsInclude="$DB.*" --nsFrom="$DB.*" --nsTo="$TARGET.*"
echo "Восстановлено в базу $TARGET"
