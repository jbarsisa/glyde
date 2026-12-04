#!/bin/bash
# Boots the local Glyde test stack. Usage: bash /tmp/sb/start.sh /path/to/glyde
set -e
APP=$1
cd /tmp/sb
export JWT_SECRET=local-test-secret-that-is-at-least-32-characters-long
export DB_URL=postgres://postgres@localhost:5433/glyde_e2e
P="psql -h localhost -p 5433 -U postgres -v ON_ERROR_STOP=1 -q"

$P -c "drop database if exists glyde_e2e with (force)" -c "create database glyde_e2e"
$P -d glyde_e2e -f prelude.sql 2>/dev/null
$P -d glyde_e2e -c "create schema if not exists auth authorization supabase_auth_admin"
rm -rf /tmp/sb/mail /tmp/sb/storage-data

GOTRUE_API_HOST=127.0.0.1 PORT=9999 \
API_EXTERNAL_URL=http://localhost:54321/auth/v1 \
GOTRUE_DB_DRIVER=postgres \
GOTRUE_DB_DATABASE_URL="postgres://supabase_auth_admin@localhost:5433/glyde_e2e?search_path=auth&sslmode=disable" \
GOTRUE_SITE_URL=http://localhost:4173/ \
GOTRUE_URI_ALLOW_LIST="http://localhost:4173/**" \
GOTRUE_JWT_SECRET=$JWT_SECRET GOTRUE_JWT_EXP=3600 GOTRUE_JWT_AUD=authenticated \
GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated GOTRUE_JWT_ADMIN_ROLES=service_role \
GOTRUE_DISABLE_SIGNUP=false GOTRUE_EXTERNAL_EMAIL_ENABLED=true GOTRUE_MAILER_AUTOCONFIRM=false \
GOTRUE_SMTP_HOST=127.0.0.1 GOTRUE_SMTP_PORT=2500 GOTRUE_SMTP_ADMIN_EMAIL=noreply@glyde.test GOTRUE_SMTP_SENDER_NAME=Glyde \
GOTRUE_SMTP_USER=x GOTRUE_SMTP_PASS=x \
GOTRUE_MAILER_URLPATHS_CONFIRMATION=/verify GOTRUE_MAILER_URLPATHS_RECOVERY=/verify \
GOTRUE_RATE_LIMIT_EMAIL_SENT=1000 GOTRUE_LOG_LEVEL=warn \
nohup ./auth > auth.log 2>&1 &
node mail.mjs > mail.log 2>&1 &

for i in $(seq 1 30); do curl -s http://127.0.0.1:9999/health >/dev/null && break; sleep 1; done
curl -s http://127.0.0.1:9999/health; echo

$P -d glyde_e2e -f after-auth.sql 2>/dev/null
$P -d glyde_e2e -f $APP/supabase/schema.sql 2>/dev/null
# test-only: tell the gateway about new messages
$P -d glyde_e2e -c "create or replace function public.notify_msg() returns trigger language plpgsql as \$\$ begin perform pg_notify('glyde_messages', new.id::text); return new; end \$\$; create trigger notify_msg after insert on public.messages for each row execute function public.notify_msg();"
$P -d glyde_e2e -c "notify pgrst, 'reload schema'"

cat > postgrest.conf <<EOF
db-uri = "postgres://authenticator@localhost:5433/glyde_e2e"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "$JWT_SECRET"
server-port = 3000
server-host = "127.0.0.1"
EOF
nohup ./postgrest postgrest.conf > postgrest.log 2>&1 &
nohup node gateway.mjs > gateway.log 2>&1 &
sleep 2
node -e "
const jwt=require('jsonwebtoken');
console.log('ANON='+jwt.sign({role:'anon',iss:'supabase'},process.env.JWT_SECRET,{expiresIn:'10y'}));
" > /tmp/sb/keys.env
cat /tmp/sb/keys.env | cut -c1-40
curl -s -o /dev/null -w "rest %{http_code}\n" http://localhost:54321/rest/v1/ -H "apikey: x"
