#!/bin/sh
# Резервная копия базы вместе с файлами (GridFS — внутри той же базы). Хранение 30 дней.
# Копии содержат персональные данные: доступ только владельцу, в git не попадают.
set -eu
umask 077
URI="${MONGODB_URI:-mongodb://127.0.0.1:27017}"
DB="${MONGODB_DB:-mutual_visits}"
DIR="${BACKUP_DIR:-backups}"
mkdir -p "$DIR"
FILE="$DIR/$DB-$(date +%Y%m%d-%H%M%S).archive.gz"
mongodump --quiet --uri="$URI" --db="$DB" --gzip --archive="$FILE.part"
mv "$FILE.part" "$FILE"
find "$DIR" -name "$DB-*.archive.gz" -mtime +30 -delete
echo "$FILE"
