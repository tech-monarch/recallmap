#!/bin/bash
# Real-server end-to-end scenarios for sign-in, route protection, sessions and headers.
# Runs the PRODUCTION build (run `npm run build` first) in four configurations and checks real HTTP responses.
# Google itself is never called: sessions are created directly in a TEST database.
#
#   TEST_DATABASE_URL=postgres://user:pw@localhost:5432/recallmap_test bash scripts/e2e-server.sh
#
# The database name MUST contain "test": tables are emptied. Needs: curl, node 24, a migrated test database, port 3200 free.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
: "${TEST_DATABASE_URL:?set TEST_DATABASE_URL (database name must contain test)}"
DB="$TEST_DATABASE_URL"
PORT="${E2E_PORT:-3200}"
B=http://localhost:$PORT
helper() { TEST_DATABASE_URL="$DB" npx tsx scripts/e2e-helper.mts "$@"; }
SECRET40=$(printf 'e%.0s' {1..40})
GOOGLE="GOOGLE_OAUTH_CLIENT_ID=e2e-client-id.apps.googleusercontent.com GOOGLE_OAUTH_CLIENT_SECRET=e2e-secret APP_ORIGIN=$B SESSION_SECRET=$SECRET40 DATABASE_URL=$DB"
start() { local log=$1; shift; curl -s -o /dev/null $B/ && { echo "PORT IN USE"; return 1; }
  setsid env "$@" npx next start -p $PORT > "$log" 2>&1 & echo $! > /tmp/recallmap-e2e-next.pid
  for i in $(seq 1 60); do curl -s -o /dev/null $B/auth/login && return 0; sleep 0.5; done; echo "no start"; tail -5 "$log"; return 1; }
stop() { local pg=$(cat /tmp/recallmap-e2e-next.pid); kill -TERM -- -$pg 2>/dev/null; for i in $(seq 1 40); do curl -s -o /dev/null $B/ || return 0; sleep 0.5; done; kill -KILL -- -$pg 2>/dev/null; sleep 1; }
code() { curl -s -o /dev/null -w "%{http_code}" "$@"; }
loc() { curl -s -o /dev/null -w "%{http_code} -> %{redirect_url}" "$@"; }
ok() { if [ "$2" = "$3" ]; then echo "  PASS  $1"; else echo "  FAIL  $1 (expected: $3 | got: $2)"; FAILS=$((FAILS+1)); fi; }
has() { if echo "$2" | grep -qi -- "$3"; then echo "  PASS  $1"; else echo "  FAIL  $1 (missing: $3)"; FAILS=$((FAILS+1)); fi; }
hasnt() { if echo "$2" | grep -qi -- "$3"; then echo "  FAIL  $1 (found: $3)"; FAILS=$((FAILS+1)); else echo "  PASS  $1"; fi; }
FAILS=0
helper reset >/dev/null

echo "=== 1. Sign-in configured, routes protected (the real production setup)"
start /tmp/recallmap-e2e-1.log $GOOGLE WORKER_MODE=off || exit 1
ok "no cookie: /dashboard redirects to sign-in with next" "$(loc $B/dashboard)" "307 -> $B/auth/login?next=%2Fdashboard"
ok "no cookie: /dashboard/map keeps the path" "$(loc $B/dashboard/map)" "307 -> $B/auth/login?next=%2Fdashboard%2Fmap"
ok "no cookie: /onboarding redirects" "$(loc $B/onboarding)" "307 -> $B/auth/login?next=%2Fonboarding"
PAGE=$(curl -s $B/auth/login)
has "login page offers Google" "$PAGE" "Continue with Google"
has "login link is the server redirect flow" "$PAGE" "/api/v1/auth/google/start"
hasnt "login page hides the public demo link" "$PAGE" "Explore the demo workspace"
hasnt "login page has no password field" "$PAGE" 'type="password"'
has "known error code shows a clear message" "$(curl -s "$B/auth/login?error=account_conflict")" "already linked to a different Google account"
hasnt "unknown error code is not echoed (no reflection)" "$(curl -s "$B/auth/login?error=%3Cscript%3Ealert(1)%3C/script%3E")" "<script>alert(1)"
ok "legacy sign-up page redirects to sign-in" "$(code $B/auth/signup)" "307"
ok "legacy forgot-password redirects" "$(code $B/auth/forgot-password)" "307"
ok "legacy reset-password redirects" "$(code "$B/auth/reset-password?token=x")" "307"
S=$(curl -s -D - -o /dev/null "$B/api/v1/auth/google/start?next=/dashboard/map")
has "start redirects to Google" "$S" "^location: https://accounts.google.com"
has "authorization URL has S256 PKCE" "$S" "code_challenge_method=S256"
has "authorization URL has a code challenge" "$S" "code_challenge="
has "authorization URL has state" "$S" "state="
has "authorization URL has a nonce" "$S" "nonce="
has "authorization URL asks openid email profile" "$S" "scope=openid"
has "authorization URL uses our client id" "$S" "client_id=e2e-client-id"
has "authorization URL uses our callback" "$S" "redirect_uri=http%3A%2F%2Flocalhost%3A3200%2Fapi%2Fv1%2Fauth%2Fgoogle%2Fcallback"
has "state cookie is HttpOnly" "$S" "rm_oauth=.*HttpOnly"
has "state cookie is SameSite=Lax" "$S" "SameSite=Lax"
hasnt "state cookie has no Domain" "$S" "Domain="
has "state cookie expires in 10 minutes" "$S" "Max-Age=600"
ok "forged callback goes back to sign-in" "$(loc "$B/api/v1/auth/google/callback?code=x&state=forged")" "302 -> $B/auth/login?error=invalid_state"
ok "callback without anything" "$(loc "$B/api/v1/auth/google/callback")" "302 -> $B/auth/login?error=invalid_state"
ok "consent denied at Google" "$(loc "$B/api/v1/auth/google/callback?error=access_denied")" "302 -> $B/auth/login?error=denied"
ok "callback ignores a spoofed Host" "$(loc -H 'Host: evil.example.com' -H 'X-Forwarded-Host: evil.example.com' "$B/api/v1/auth/google/callback?error=access_denied")" "302 -> $B/auth/login?error=denied"
ok "GET /api/v1/me without a session is 401" "$(code $B/api/v1/me)" "401"
has "401 uses the standard error envelope" "$(curl -s $B/api/v1/me)" '"code":"unauthenticated"'
ok "forged cookie: /api/v1/me is 401" "$(code -H 'Cookie: rm_session=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' $B/api/v1/me)" "401"
ok "forged cookie: page guard sends the user to sign-in" "$(loc -H 'Cookie: rm_session=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' $B/dashboard)" "307 -> $B/auth/login"
ok "sign-out without Origin is refused (CSRF)" "$(code -X POST $B/api/v1/auth/signout)" "403"
ok "sign-out from a foreign Origin is refused" "$(code -X POST -H 'Origin: https://evil.example.com' -H 'x-recallmap-client: web' $B/api/v1/auth/signout)" "403"
ok "sign-out without the client header is refused" "$(code -X POST -H "Origin: $B" $B/api/v1/auth/signout)" "403"
ok "PATCH /me from a foreign Origin is refused even with a header" "$(code -X PATCH -H 'Origin: https://evil.example.com' -H 'x-recallmap-client: web' -H 'content-type: application/json' -d '{"name":"x"}' $B/api/v1/me)" "403"
H=$(curl -s -D - -o /dev/null $B/auth/login)
has "security header: nosniff" "$H" "x-content-type-options: nosniff"
has "security header: frame protection" "$H" "x-frame-options: DENY"
has "security header: referrer policy" "$H" "referrer-policy: strict-origin-when-cross-origin"
has "security header: permissions policy" "$H" "permissions-policy:"
has "security header: COOP" "$H" "cross-origin-opener-policy: same-origin"
hasnt "no HSTS over plain http" "$H" "strict-transport-security"

echo "--- signed-in user, not onboarded"
J=$(helper session new.user@example.com "Nia Okafor" no); TOK=$(echo $J | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).token))')
C="Cookie: rm_session=$TOK"
ok "dashboard sends an un-onboarded user to onboarding" "$(loc -H "$C" $B/dashboard)" "307 -> $B/onboarding"
ONB=$(curl -s -H "$C" $B/onboarding)
has "onboarding greets by first name from the server profile" "$ONB" "Welcome, Nia"
has "onboarding offers a skip" "$ONB" "Skip for now"
ME=$(curl -s -D - -H "$C" $B/api/v1/me)
has "GET /api/v1/me returns the profile" "$ME" '"email":"new.user@example.com"'
has "me response is uncached" "$ME" "cache-control: no-store"
hasnt "me response has no token or hash fields" "$ME" "id_hash"
ok "client-supplied user id is ignored" "$(curl -s -H "$C" "$B/api/v1/me?userId=00000000-0000-4000-8000-000000000000" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).name))')" "Nia Okafor"
ok "complete onboarding" "$(code -X POST -H "$C" -H "Origin: $B" -H 'x-recallmap-client: web' $B/api/v1/me/onboarding/complete)" "200"
ok "finished user: /onboarding goes on to the workspace" "$(loc -H "$C" $B/onboarding)" "307 -> $B/dashboard"
ok "finished user: dashboard renders" "$(code -H "$C" $B/dashboard)" "200"
ok "finished user: another app page renders" "$(code -H "$C" $B/dashboard/map)" "200"
ok "signed-in user visiting sign-in is sent to the workspace" "$(loc -H "$C" $B/auth/login)" "307 -> $B/dashboard"
ok "save learning preferences" "$(code -X PUT -H "$C" -H "Origin: $B" -H 'x-recallmap-client: web' -H 'content-type: application/json' -d '{"goals":"Pass the exam"}' $B/api/v1/me/learning-preferences)" "200"
ok "bad preference value rejected" "$(code -X PUT -H "$C" -H "Origin: $B" -H 'x-recallmap-client: web' -H 'content-type: application/json' -d '{"theme":"neon"}' $B/api/v1/me/app-preferences)" "400"
ok "smuggled user id in a preference body rejected" "$(code -X PUT -H "$C" -H "Origin: $B" -H 'x-recallmap-client: web' -H 'content-type: application/json' -d '{"userId":"x","theme":"dark"}' $B/api/v1/me/app-preferences)" "400"
LIST=$(curl -s -H "$C" $B/api/v1/me/sessions); has "session list marks the current session" "$LIST" '"current":true'
J2=$(helper session other.user@example.com "Other Person" yes); TOK2=$(echo $J2 | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).token))'); OTHERID=$(helper sessionid other.user@example.com)
ok "another user's session id cannot be revoked (404)" "$(code -X DELETE -H "$C" -H "Origin: $B" -H 'x-recallmap-client: web' $B/api/v1/me/sessions/$OTHERID)" "404"
ok "the other user's session still works" "$(code -H "Cookie: rm_session=$TOK2" $B/api/v1/me)" "200"
OUT=$(curl -s -D - -o /dev/null -X POST -H "$C" -H "Origin: $B" -H 'x-recallmap-client: web' $B/api/v1/auth/signout)
has "sign-out returns 204" "$OUT" "HTTP/1.1 204"
has "sign-out clears the cookie" "$OUT" "rm_session=;.*Max-Age=0"
ok "after sign-out the session is dead (API)" "$(code -H "$C" $B/api/v1/me)" "401"
ok "after sign-out the session is dead (page)" "$(loc -H "$C" $B/dashboard)" "307 -> $B/auth/login"
[ -n "$TOK" ] && [ -n "$TOK2" ] && echo "  PASS  (harness check) both session tokens were created" || { echo "  FAIL  harness: empty session token"; FAILS=$((FAILS+1)); }
stop

echo; echo "=== 2. Sign-in NOT configured (frontend-only mode keeps working)"
start /tmp/recallmap-e2e-2.log WORKER_MODE=off || exit 1
ok "dashboard stays open (demo)" "$(code $B/dashboard)" "200"
ok "dashboard sub-page open" "$(code $B/dashboard/progress)" "200"
P=$(curl -s $B/auth/login)
has "login says sign-in is not set up" "$P" "Sign-in is not set up"
has "login offers the demo" "$P" "Explore the demo workspace"
ok "auth API answers 503" "$(code $B/api/v1/me)" "503"
has "503 says not_configured" "$(curl -s $B/api/v1/me)" '"code":"not_configured"'
ok "start answers 503" "$(code $B/api/v1/auth/google/start)" "503"
has "onboarding shows the open-demo placeholder" "$(curl -s $B/onboarding)" "Sign-in is not set up on this server"
ok "health still works" "$(code $B/api/v1/health)" "200"
stop

echo; echo "=== 3. Sign-in configured but PROTECT_APP_ROUTES=false (open demo by choice)"
start /tmp/recallmap-e2e-3.log $GOOGLE WORKER_MODE=off PROTECT_APP_ROUTES=false || exit 1
ok "dashboard open" "$(code $B/dashboard)" "200"
has "login shows the demo link" "$(curl -s $B/auth/login)" "Explore the demo workspace"
has "login still offers Google" "$(curl -s $B/auth/login)" "Continue with Google"
ok "onboarding still needs a session" "$(loc $B/onboarding)" "307 -> $B/auth/login"
stop

echo; echo "=== 4. Invalid configuration fails closed"
start /tmp/recallmap-e2e-4.log GOOGLE_OAUTH_CLIENT_ID=only-id WORKER_MODE=off || { echo "  (server start probe failed)"; }
ok "dashboard does not render unprotected" "$(code $B/dashboard)" "500"
P=$(curl -s $B/auth/login)
has "login shows the not-set-up state" "$P" "Sign-in is not set up"
hasnt "login does not offer the demo when config is broken" "$P" "Explore the demo workspace"
ok "health reports down" "$(code $B/api/v1/health)" "503"
stop

echo; echo "=== 5. Library: real server, embedded worker, local disk storage, real files"
STORE=/tmp/recallmap-e2e-store; rm -rf "$STORE" /tmp/rm-e2e-files; mkdir -p /tmp/rm-e2e-files
helper reset >/dev/null; helper seed >/dev/null
helper fixture pdf /tmp/rm-e2e-files/lecture-notes.pdf; helper fixture scanned-pdf /tmp/rm-e2e-files/scan.pdf; helper fixture docx /tmp/rm-e2e-files/cells.docx; helper fixture fake-pdf /tmp/rm-e2e-files/fake.pdf
start /tmp/recallmap-e2e-5.log $GOOGLE WORKER_MODE=embedded STORAGE_DRIVER=local STORAGE_LOCAL_DIR=$STORE DEV_MAX_UPLOAD_MB=5 || exit 1
jget() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{let v=JSON.parse(s);for(const k of process.argv[1].split("."))v=v?.[k];console.log(v===undefined?"":typeof v==="object"?JSON.stringify(v):v)}catch{console.log("")}})' "$1"; }
tokof() { echo "$1" | jget token; }
LA=$(helper session lib.a@example.com "Lib A" yes); CA="Cookie: rm_session=$(tokof "$LA")"
LB=$(helper session lib.b@example.com "Lib B" yes); CB="Cookie: rm_session=$(tokof "$LB")"
W=(-H "Origin: $B" -H 'x-recallmap-client: web')
J=(-H 'content-type: application/json')
ok "library without a session is 401" "$(code $B/api/v1/library)" "401"
ok "creating a subject without the client header is refused" "$(code -X POST -H "$CA" -H "Origin: $B" "${J[@]}" -d '{"title":"X"}' $B/api/v1/subjects)" "403"
TPL=$(curl -s -H "$CA" $B/api/v1/curriculum/templates)
has "curriculum outlines are available (school and tertiary)" "$TPL" '"audience":"tertiary"'
hasnt "outlines mention no examination board" "$TPL" "WAEC\|NECO\|JAMB"
SUB=$(curl -s -X POST -H "$CA" "${W[@]}" "${J[@]}" -d '{"title":"Biology","context":"school","levelLabel":"SS 2"}' $B/api/v1/subjects); SID=$(echo "$SUB" | jget id)
has "independent-or-school subject created" "$SUB" '"title":"Biology"'
ok "duplicate subject name is a conflict" "$(code -X POST -H "$CA" "${W[@]}" "${J[@]}" -d '{"title":"biology"}' $B/api/v1/subjects)" "409"
SIZE=$(stat -c %s /tmp/rm-e2e-files/lecture-notes.pdf)
DECL=$(curl -s -X POST -H "$CA" "${W[@]}" "${J[@]}" -d "{\"filename\":\"lecture-notes.pdf\",\"contentType\":\"application/pdf\",\"size\":$SIZE}" $B/api/v1/subjects/$SID/materials/uploads); MID=$(echo "$DECL" | jget material.id)
ok "upload declared (awaiting upload)" "$(echo "$DECL" | jget material.status)" "awaiting_upload"
ok "another user cannot upload into it (404)" "$(code -X PUT -H "$CB" "${W[@]}" --data-binary @/tmp/rm-e2e-files/lecture-notes.pdf $B/api/v1/materials/$MID/content)" "404"
PUT=$(curl -s -X PUT -H "$CA" "${W[@]}" -H 'content-type: application/octet-stream' --data-binary @/tmp/rm-e2e-files/lecture-notes.pdf $B/api/v1/materials/$MID/content)
ok "bytes accepted and queued" "$(echo "$PUT" | jget status)" "queued"
waitfor() { local want=$1 id=$2 cookie=$3 st=""; for i in $(seq 1 80); do st=$(curl -s -H "$cookie" $B/api/v1/materials/$id | jget status); [ "$st" = "$want" ] && { echo "$st"; return; }; [ "$st" = "failed" ] && [ "$want" != "failed" ] && { echo "$st"; return; }; sleep 0.5; done; echo "timeout($st)"; }
ok "the embedded worker processes the PDF to ready" "$(waitfor ready $MID "$CA")" "ready"
MAT=$(curl -s -H "$CA" $B/api/v1/materials/$MID)
ok "page count recorded" "$(echo "$MAT" | jget pageCount)" "2"
TXT=$(curl -s -H "$CA" $B/api/v1/materials/$MID/text)
has "the extracted text is readable" "$TXT" "Photosynthesis converts light energy"
has "sections keep their page numbers" "$TXT" '"pageStart":2'
ok "another user's material is 404" "$(code -H "$CB" $B/api/v1/materials/$MID)" "404"
ok "another user's text is 404" "$(code -H "$CB" $B/api/v1/materials/$MID/text)" "404"
ok "another user cannot delete it (404)" "$(code -X DELETE -H "$CB" "${W[@]}" $B/api/v1/materials/$MID)" "404"
ok "another user cannot delete the subject (404)" "$(code -X DELETE -H "$CB" "${W[@]}" "$B/api/v1/subjects/$SID?confirm=yes")" "404"
ok "another user's library is empty" "$(curl -s -H "$CB" $B/api/v1/library | jget subjects)" "[]"
ok "original files are not served back by GET" "$(code -H "$CA" $B/api/v1/materials/$MID/content)" "405"
ok "the stored original sits outside the web root and is not reachable by URL" "$(code $B/.data/objects/u/x/m/$MID/original)" "404"
# rejected uploads
FSZ=$(stat -c %s /tmp/rm-e2e-files/fake.pdf)
FD=$(curl -s -X POST -H "$CA" "${W[@]}" "${J[@]}" -d "{\"filename\":\"fake.pdf\",\"contentType\":\"application/pdf\",\"size\":$FSZ}" $B/api/v1/subjects/$SID/materials/uploads); FID=$(echo "$FD" | jget material.id)
ok "a program renamed .pdf is refused by its real bytes (415)" "$(code -X PUT -H "$CA" "${W[@]}" --data-binary @/tmp/rm-e2e-files/fake.pdf $B/api/v1/materials/$FID/content)" "415"
ok "the refused upload left no material behind" "$(code -H "$CA" $B/api/v1/materials/$FID)" "404"
ok "an unsupported type is refused before any bytes (415)" "$(code -X POST -H "$CA" "${W[@]}" "${J[@]}" -d '{"filename":"run.exe","contentType":"application/x-msdownload","size":100}' $B/api/v1/subjects/$SID/materials/uploads)" "415"
ok "an oversize file is refused before any bytes (413)" "$(code -X POST -H "$CA" "${W[@]}" "${J[@]}" -d '{"filename":"big.pdf","contentType":"application/pdf","size":99999999}' $B/api/v1/subjects/$SID/materials/uploads)" "413"
ok "the same file twice in one subject is a conflict" "$(D2=$(curl -s -X POST -H "$CA" "${W[@]}" "${J[@]}" -d "{\"filename\":\"again.pdf\",\"contentType\":\"application/pdf\",\"size\":$SIZE}" $B/api/v1/subjects/$SID/materials/uploads); code -X PUT -H "$CA" "${W[@]}" --data-binary @/tmp/rm-e2e-files/lecture-notes.pdf $B/api/v1/materials/$(echo "$D2" | jget material.id)/content)" "409"
# scanned PDF: honest failure
SSZ=$(stat -c %s /tmp/rm-e2e-files/scan.pdf)
SD=$(curl -s -X POST -H "$CA" "${W[@]}" "${J[@]}" -d "{\"filename\":\"scan.pdf\",\"contentType\":\"application/pdf\",\"size\":$SSZ}" $B/api/v1/subjects/$SID/materials/uploads); SCID=$(echo "$SD" | jget material.id)
curl -s -o /dev/null -X PUT -H "$CA" "${W[@]}" --data-binary @/tmp/rm-e2e-files/scan.pdf $B/api/v1/materials/$SCID/content
ok "a scanned PDF ends as failed, not stuck" "$(waitfor failed $SCID "$CA")" "failed"
SM=$(curl -s -H "$CA" $B/api/v1/materials/$SCID)
has "the failure says why, in plain words" "$SM" "OCR"
has "the failure has a stable code" "$SM" '"errorCode":"unsupported_file"'
ok "a failed material can be retried" "$(curl -s -X POST -H "$CA" "${W[@]}" $B/api/v1/materials/$SCID/retry | jget status)" "queued"
ok "and fails again for the same reason" "$(waitfor failed $SCID "$CA")" "failed"
# docx and pasted text
DSZ=$(stat -c %s /tmp/rm-e2e-files/cells.docx)
DD=$(curl -s -X POST -H "$CA" "${W[@]}" "${J[@]}" -d "{\"filename\":\"cells.docx\",\"contentType\":\"application/vnd.openxmlformats-officedocument.wordprocessingml.document\",\"size\":$DSZ}" $B/api/v1/subjects/$SID/materials/uploads); DID=$(echo "$DD" | jget material.id)
curl -s -o /dev/null -X PUT -H "$CA" "${W[@]}" --data-binary @/tmp/rm-e2e-files/cells.docx $B/api/v1/materials/$DID/content
ok "a Word document is processed to ready" "$(waitfor ready $DID "$CA")" "ready"
has "its heading became a section" "$(curl -s -H "$CA" $B/api/v1/materials/$DID/text)" '"heading":"Cells"'
PT=$(curl -s -X POST -H "$CA" "${W[@]}" "${J[@]}" -d '{"title":"My notes","text":"Mitochondria produce ATP through cellular respiration in the cell."}' $B/api/v1/subjects/$SID/materials); PID=$(echo "$PT" | jget id)
ok "pasted text is processed to ready" "$(waitfor ready $PID "$CA")" "ready"
LIBR=$(curl -s -H "$CA" $B/api/v1/library)
has "the library reports a running worker" "$LIBR" '"workerAlive":true'
ok "stored originals exist on disk for the kept materials" "$([ $(find $STORE -type f ! -name '*.type' | wc -l) -ge 3 ] && echo yes || echo no)" "yes"
# deletion
ok "deleting a subject needs confirmation" "$(code -X DELETE -H "$CA" "${W[@]}" $B/api/v1/subjects/$SID)" "400"
ok "deleting a subject with confirmation succeeds" "$(code -X DELETE -H "$CA" "${W[@]}" "$B/api/v1/subjects/$SID?confirm=yes")" "204"
ok "the library is empty afterwards" "$(curl -s -H "$CA" $B/api/v1/library | jget subjects)" "[]"
ok "every stored original was removed from disk" "$(find $STORE -type f | wc -l | tr -d ' ')" "0"
ok "the material text is gone too" "$(code -H "$CA" $B/api/v1/materials/$MID/text)" "404"
ok "the library page renders for a signed-in user" "$(code -H "$CA" $B/dashboard/library)" "200"
stop

echo; echo "=== 6. Knowledge graph: real server, embedded worker, real queue, sample material"
rm -rf "$STORE"; mkdir -p "$STORE"
helper reset >/dev/null; helper seed >/dev/null
start /tmp/recallmap-e2e-6.log $GOOGLE WORKER_MODE=embedded STORAGE_DRIVER=local STORAGE_LOCAL_DIR=$STORE DEV_MAX_UPLOAD_MB=5 || exit 1
KA=$(helper session kg.a@example.com "KG A" yes); CKA="Cookie: rm_session=$(tokof "$KA")"
KB=$(helper session kg.b@example.com "KG B" yes); CKB="Cookie: rm_session=$(tokof "$KB")"
gq() { curl -s -H "$CKA" $B/api/v1/subjects/$KSID/graph | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const g=JSON.parse(s);console.log(eval(process.argv[1]))})' "$1"; }
cid() { gq "g.concepts.find(c=>c.name===\"$1\")?.id ?? \"\""; }
waitrun() { local st=""; for i in $(seq 1 120); do st=$(gq 'g.runs[0]?.status ?? ""'); [ "$st" = "succeeded" ] || [ "$st" = "failed" ] || [ "$st" = "partial" ] && { echo "$st"; return; }; sleep 0.5; done; echo "timeout($st)"; }
ok "the graph needs a session" "$(code $B/api/v1/subjects/00000000-0000-4000-8000-000000000001/graph)" "401"
SAMPLE=$(curl -s -X POST -H "$CKA" "${W[@]}" $B/api/v1/sample-subject); KSID=$(echo "$SAMPLE" | jget id)
ok "the sample subject is created" "$(echo "$SAMPLE" | jget title)" "Sample: Databases and Transactions"
for i in $(seq 1 120); do n=$(curl -s -H "$CKA" $B/api/v1/library | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).materials.filter(m=>m.status==="ready"&&m.dataSource==="synthetic").length))'); [ "$n" = "3" ] && break; sleep 0.5; done
ok "its three synthetic materials are processed by the real pipeline" "$n" "3"
ok "extraction is available for sample material" "$(gq 'g.ai.canExtract')" "true"
ok "a graph starts empty" "$(gq 'g.concepts.length')" "0"
RUN=$(curl -s -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{}' $B/api/v1/subjects/$KSID/extractions)
ok "starting a run is accepted" "$(echo "$RUN" | jget status)" "queued"
ok "a second run while one is active is refused" "$(code -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{}' $B/api/v1/subjects/$KSID/extractions)" "409"
ok "the real worker finishes the run" "$(waitrun)" "succeeded"
ok "22 concepts were proposed" "$(gq 'g.concepts.length')" "22"
ok "all of them are proposals, not accepted knowledge" "$(gq 'g.concepts.every(c=>c.reviewStatus==="proposed"&&c.origin==="ai")')" "true"
ok "connections were proposed too, with prerequisites among them" "$(gq 'g.edges.length>=13 && g.edges.some(e=>e.relation==="prerequisite")')" "true"
ok "some connections are marked inferred (no quote), not passed off as stated" "$(gq 'g.edges.some(e=>e.basis==="inferred"&&e.evidenceCount===0&&e.rationale.length>10)')" "true"
TXN=$(cid Transaction)
EV=$(curl -s -H "$CKA" "$B/api/v1/evidence?conceptId=$TXN")
has "a concept's evidence is a verified quote from the material" "$EV" '"state":"verified"'
has "and names the material it came from" "$EV" 'Sample 2: Transactions and recovery'
ok "another user sees none of it: graph is 404" "$(code -H "$CKB" $B/api/v1/subjects/$KSID/graph)" "404"
ok "another user's evidence request is empty" "$(curl -s -H "$CKB" "$B/api/v1/evidence?conceptId=$TXN" | jget evidence)" "[]"
ok "another user cannot accept a concept (404)" "$(code -X POST -H "$CKB" "${W[@]}" -H 'content-type: application/json' -d '{"action":"confirm"}' $B/api/v1/concepts/$TXN/review)" "404"
ok "accepting without the client header is refused" "$(code -X POST -H "$CKA" -H "Origin: $B" -H 'content-type: application/json' -d '{"action":"confirm"}' $B/api/v1/concepts/$TXN/review)" "403"
ok "a connection cannot be accepted before its concepts" "$(code -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{"action":"confirm"}' $B/api/v1/edges/$(gq 'g.edges[0].id')/review)" "400"
ALL=$(curl -s -H "$CKA" $B/api/v1/subjects/$KSID/graph | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const g=JSON.parse(s);console.log(JSON.stringify({action:"confirm",conceptIds:g.concepts.map(c=>c.id),edgeIds:g.edges.map(e=>e.id)}))})')
ok "accept all: concepts and connections accepted together" "$(curl -s -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d "$ALL" $B/api/v1/subjects/$KSID/review | jget concepts)" "22"
ok "now they are accepted knowledge" "$(gq 'g.concepts.every(c=>c.reviewStatus==="confirmed")')" "true"
LOCK=$(cid Lock)
curl -s -o /dev/null -X PATCH -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{"summary":"A lock, in my own words."}' $B/api/v1/concepts/$LOCK
ok "regenerating: a new run is accepted" "$(curl -s -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{}' $B/api/v1/subjects/$KSID/extractions | jget status)" "queued"
ok "and finishes" "$(waitrun)" "succeeded"
ok "regeneration added no duplicate concepts" "$(gq 'g.concepts.length')" "22"
ok "and created nothing new" "$(gq 'g.runs[0].report.createdConcepts+"/"+g.runs[0].report.createdEdges')" "0/0"
ok "the learner's own wording survived the rerun" "$(gq 'g.concepts.find(c=>c.name==="Lock").summary')" "A lock, in my own words."
ok "accepted concepts stayed accepted" "$(gq 'g.concepts.every(c=>c.reviewStatus==="confirmed")')" "true"
echo "--- B6 assessment engine (real HTTP, real pipeline, rule-based questions; no provider is contacted)"
dbq() { node -e 'const {Client}=require("pg");const c=new Client({connectionString:process.argv[1]});c.connect().then(()=>c.query(process.argv[2])).then(r=>{console.log(r.rows[0]?String(Object.values(r.rows[0])[0]):"");return c.end()})' "$DB" "$1"; }
ok "assessment coverage needs a session" "$(code $B/api/v1/subjects/$KSID/assessment-coverage)" "401"
ok "generating questions without the client header is refused (CSRF)" "$(code -X POST -H "$CKA" -H "Origin: $B" -H 'content-type: application/json' -d '{}' $B/api/v1/subjects/$KSID/questions/generate)" "403"
ok "another learner cannot read this subject's coverage (404)" "$(code -H "$CKB" $B/api/v1/subjects/$KSID/assessment-coverage)" "404"
ok "another learner cannot generate for it (404)" "$(code -X POST -H "$CKB" "${W[@]}" -H 'content-type: application/json' -d '{}' $B/api/v1/subjects/$KSID/questions/generate)" "404"
ok "unknown fields in a generate request are refused" "$(code -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{"userId":"x"}' $B/api/v1/subjects/$KSID/questions/generate)" "400"
GEN=$(curl -s -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{}' $B/api/v1/subjects/$KSID/questions/generate)
ok "questions are generated for the confirmed concepts" "$(echo "$GEN" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const g=JSON.parse(s);console.log(g.validated>=44&&g.rejected===0&&g.concepts.length===22)})')" "true"
ok "and the generator says it is not AI" "$(echo "$GEN" | jget generator.isAi)" "false"
ok "a repeat creates nothing new (idempotent)" "$(curl -s -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{}' $B/api/v1/subjects/$KSID/questions/generate | jget validated)" "0"
ok "every stored question has a verified source quote that is really in the material" "$(dbq "select count(*) from assessment_question_versions v where not exists (select 1 from assessment_question_sources s join material_texts mt on mt.material_id=s.material_id where s.version_id=v.id and s.state='verified' and strpos(mt.text,s.quote)>0)")" "0"
COV=$(curl -s -H "$CKA" $B/api/v1/subjects/$KSID/assessment-coverage)
ok "coverage lists every confirmed concept and no weakness is claimed" "$(echo "$COV" | node -e 'let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{const c=JSON.parse(s);console.log(c.concepts.length===22&&!/weak|gap|struggl/i.test(s))})')" "true"
CIDS=$(echo "$COV" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).concepts.slice(0,4).map(c=>c.conceptId).join(",")))')
CJ=$(echo "$CIDS" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.stringify(s.trim().split(","))))')
ok "an assessment cannot be larger than 20 questions" "$(code -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d "{\"kind\":\"check\",\"conceptIds\":$CJ,\"size\":21}" $B/api/v1/subjects/$KSID/assessments)" "400"
ok "retention checks are not created over HTTP" "$(code -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d "{\"kind\":\"retention_check\",\"conceptIds\":$CJ,\"size\":4}" $B/api/v1/subjects/$KSID/assessments)" "400"
AS=$(curl -s -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d "{\"kind\":\"check\",\"conceptIds\":$CJ,\"size\":4}" $B/api/v1/subjects/$KSID/assessments)
AID=$(echo "$AS" | jget assessment.id); ATT=$(echo "$AS" | jget attempt.id)
ok "an assessment of four questions is composed with an attempt in progress" "$(echo "$AS" | jget attempt.status)/$(echo "$AS" | jget attempt.items.length)" "in_progress/4"
hasnt "the in-progress attempt carries no key, score or feedback" "$AS" 'isCorrect\|answerKey\|"score"\|observation\|"quote"'
ok "the Practice hub and the attempt page (where a review session sends the learner) render for the signed-in learner" "$(code -H "$CKA" $B/dashboard/practice)/$(code -H "$CKA" $B/dashboard/practice/attempt/$ATT)" "200/200"
ok "no cookie: the attempt page sends the visitor to sign-in with the path kept" "$(loc $B/dashboard/practice/attempt/$ATT)" "307 -> $B/auth/login?next=%2Fdashboard%2Fpractice%2Fattempt%2F$ATT"
ok "another learner cannot read the attempt (404)" "$(code -H "$CKB" $B/api/v1/attempts/$ATT)" "404"
ok "or answer in it (404)" "$(code -X PUT -H "$CKB" "${W[@]}" -H 'content-type: application/json' -d '{"response":null}' $B/api/v1/attempts/$ATT/answers/1)" "404"
ok "or submit it (404)" "$(code -X POST -H "$CKB" "${W[@]}" $B/api/v1/attempts/$ATT/submit)" "404"
ok "starting a second attempt while one is open is refused (409)" "$(code -X POST -H "$CKA" "${W[@]}" $B/api/v1/assessments/$AID/attempts)" "409"
Q1=$(echo "$AS" | jget attempt.items.0.questionId); F1=$(echo "$AS" | jget attempt.items.0.format)
KEY=$(dbq "select v.answer_key->>'optionKey' from assessment_question_versions v join assessment_questions q on q.id=v.question_id and v.version_no=q.current_version_no where q.id='$Q1'")
KEYSQL="from assessment_question_versions v join assessment_questions q on q.id=v.question_id and v.version_no=q.current_version_no where q.id='$Q1'"
case "$F1" in
  multiple_choice) RESP="{\"response\":{\"kind\":\"option\",\"optionKey\":\"$KEY\"}}" ;;
  true_false) RESP="{\"response\":{\"kind\":\"boolean\",\"value\":$(dbq "select v.answer_key->>'value' $KEYSQL")}}" ;;
  *) RESP="{\"response\":{\"kind\":\"text\",\"text\":\"$(dbq "select v.answer_key->'accepted'->>0 $KEYSQL")\"}}" ;;
esac
ok "a response of the wrong kind for the question is refused (400)" "$(code -X PUT -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{"response":{"kind":"option","optionKey":"zzz"}}' $B/api/v1/attempts/$ATT/answers/1)" "400"
ok "the right answer to the first question is saved" "$(code -X PUT -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d "$RESP" $B/api/v1/attempts/$ATT/answers/1)" "200"
SUB=$(curl -s -X POST -H "$CKA" "${W[@]}" $B/api/v1/attempts/$ATT/submit)
ok "submitting grades only what was answered: 1 correct, 3 skipped" "$(echo "$SUB" | jget summary.correct)/$(echo "$SUB" | jget summary.skipped)/$(echo "$SUB" | jget summary.answered)" "1/3/1"
has "the result shows the learner's own source passage" "$SUB" '"state":"verified"'
ok "exactly one evidence row was written" "$(dbq "select count(*) from assessment_evidence")" "1"
ok "a second submit returns the same result and writes no second evidence" "$(curl -s -X POST -H "$CKA" "${W[@]}" $B/api/v1/attempts/$ATT/submit | jget summary.correct)/$(dbq "select count(*) from assessment_evidence")" "1/1"
ok "one evidence event was emitted" "$(dbq "select count(*) from learning_events where type='evidence.recorded'")" "1"
ok "a graded attempt cannot be abandoned (409)" "$(code -X POST -H "$CKA" "${W[@]}" $B/api/v1/attempts/$ATT/abandon)" "409"
RT=$(curl -s -X POST -H "$CKA" "${W[@]}" $B/api/v1/assessments/$AID/attempts)
ok "a retake is attempt 2 with the same questions" "$(echo "$RT" | jget attemptNo)/$(echo "$RT" | jget items.0.questionId)" "2/$Q1"
RTID=$(echo "$RT" | jget id)
ok "submitting a retake with nothing answered creates no evidence at all" "$(curl -s -X POST -H "$CKA" "${W[@]}" $B/api/v1/attempts/$RTID/submit | jget summary.skipped)/$(dbq "select count(*) from assessment_evidence")" "4/1"
ok "history lists the assessment with both attempts" "$(curl -s -H "$CKA" $B/api/v1/subjects/$KSID/assessments | jget items.0.attempts.length)" "2"
ok "another learner sees none of it" "$(curl -s -H "$CKB" $B/api/v1/subjects/$KSID/assessments | jget error.code)" "not_found"
ok "flagging a question needs the client header (CSRF)" "$(code -X POST -H "$CKA" -H "Origin: $B" -H 'content-type: application/json' -d '{"reason":"unclear"}' $B/api/v1/questions/$Q1/flag)" "403"
ok "another learner cannot flag it (404)" "$(code -X POST -H "$CKB" "${W[@]}" -H 'content-type: application/json' -d '{"reason":"unclear"}' $B/api/v1/questions/$Q1/flag)" "404"
FL=$(curl -s -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{"reason":"unclear"}' $B/api/v1/questions/$Q1/flag)
ok "flagging retires the question and excludes its evidence" "$(echo "$FL" | jget status)/$(echo "$FL" | jget excludedEvidence)" "retired/1"
ok "flagging again is idempotent" "$(curl -s -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{"reason":"unclear"}' $B/api/v1/questions/$Q1/flag | jget excludedEvidence)" "0"
ok "the exclusion is recorded and one exclusion event was emitted" "$(dbq "select count(*) from assessment_evidence where excluded_reason='question_flagged'")/$(dbq "select count(*) from learning_events where type='evidence.exclusion_changed'")" "1/1"
ok "the database refuses to alter evidence (immutable)" "$(dbq "select 'x'" >/dev/null; node -e 'const {Client}=require("pg");const c=new Client({connectionString:process.argv[1]});c.connect().then(()=>c.query("update assessment_evidence set score=0")).then(()=>{console.log("allowed");return c.end()},e=>{console.log(/immutable/.test(e.message)?"refused":e.message);return c.end()})' "$DB")" "refused"
ok "and to delete it directly" "$(node -e 'const {Client}=require("pg");const c=new Client({connectionString:process.argv[1]});c.connect().then(()=>c.query("delete from assessment_evidence")).then(()=>{console.log("allowed");return c.end()},e=>{console.log(/cannot be deleted directly/.test(e.message)?"refused":e.message);return c.end()})' "$DB")" "refused"
ok "a question that was flagged is never offered again" "$(for i in 1 2 3; do curl -s -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d "{\"kind\":\"practice\",\"conceptIds\":$CJ,\"size\":12}" $B/api/v1/subjects/$KSID/assessments | grep -c "$Q1"; done | sort -u | tr -d '\n')" "0"
echo "--- integration: B7, B8, B9, the landing page and the shared routes on the real server (added by the integration owner; NOT yet executed when written)"
# the route that two phases share: the baseline POST (bulk concept review) and B9's GET (retention overview) coexist on one path
ok "GET /subjects/:id/review without a session is 401" "$(code $B/api/v1/subjects/$KSID/review)" "401"
ok "GET /subjects/:id/review (B9 overview) answers for the owner" "$(code -H "$CKA" $B/api/v1/subjects/$KSID/review)" "200"
ok "and is identical to /review/overview" "$(curl -s -H "$CKA" $B/api/v1/subjects/$KSID/review | md5sum)" "$(curl -s -H "$CKA" $B/api/v1/subjects/$KSID/review/overview | md5sum)"
RP=$(code -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{"action":"confirm","conceptIds":[],"edgeIds":[]}' $B/api/v1/subjects/$KSID/review)
ok "the baseline POST on the same path is still routed (not 404 or 405)" "$([ "$RP" = 404 ] || [ "$RP" = 405 ] && echo "$RP" || echo routed)" "routed"
# B7, B8, B9 data endpoints: protected, and another learner cannot read the owner's subject
for ep in learner-state recommendations review/overview review/schedule learning-path goals; do
  ok "B7/B8/B9 $ep: no session is 401" "$(code $B/api/v1/subjects/$KSID/$ep)" "401"
  ok "B7/B8/B9 $ep: the owner is answered" "$(code -H "$CKA" $B/api/v1/subjects/$KSID/$ep)" "200"
  ok "B7/B8/B9 $ep: another learner gets 404, never the owner's data" "$(code -H "$CKB" $B/api/v1/subjects/$KSID/$ep)" "404"
done
# the pages: protected, and present for the signed-in learner
for pg in dashboard dashboard/review dashboard/recommendations dashboard/practice dashboard/progress dashboard/gaps dashboard/history; do
  ok "page /$pg: signed in renders" "$(code -H "$CKA" $B/$pg)" "200"
  ok "page /$pg: signed out goes to sign-in" "$(loc $B/$pg | cut -d' ' -f1)" "307"
done
# the public landing page and its entry points
ok "the landing page is public" "$(code $B/)" "200"
has "the landing page carries the tagline" "$(curl -s $B/)" "Understand more."
has "the landing page links to sign-in" "$(curl -s $B/)" 'href="/auth/login"'
ok "the landing page is also public for a signed-in learner" "$(code -H "$CKA" $B/)" "200"
ok "a signed-in learner who follows a landing CTA is sent to the dashboard" "$(loc -H "$CKA" $B/auth/login)" "307 -> $B/dashboard"
ok "a signed-out visitor following a landing CTA gets the sign-in page" "$(code $B/auth/login)" "200"

# the AI gate on the real server: the learner's own material is never extracted
LS=$(curl -s -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{"title":"My own notes"}' $B/api/v1/subjects); LSID=$(echo "$LS" | jget id)
curl -s -o /dev/null -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{"title":"Private","text":"Learner private note: a cache is a fast store that keeps recent results. Eviction is the removal of old entries."}' $B/api/v1/subjects/$LSID/materials
for i in $(seq 1 80); do st=$(curl -s -H "$CKA" $B/api/v1/subjects/$LSID/materials | jget materials.0.status); [ "$st" = "ready" ] && break; sleep 0.5; done
ok "the learner's own material finishes processing" "$st" "ready"
ok "extracting it is refused (403): AI extraction is not enabled for real material" "$(code -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{}' $B/api/v1/subjects/$LSID/extractions)" "403"
LG=$(curl -s -H "$CKA" $B/api/v1/subjects/$LSID/graph)
ok "the screen is told why, in plain words" "$(echo "$LG" | jget ai.canExtract)" "false"
has "with the reason" "$LG" "not enabled for your own uploaded materials"
ok "no run was ever created for it" "$(echo "$LG" | jget runs)" "[]"
# you can still build a graph by hand on your own material
ok "a concept can be added by hand" "$(curl -s -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{"name":"Cache","summary":"A fast store."}' $B/api/v1/subjects/$LSID/concepts | jget reviewStatus)" "confirmed"
# deleting a source erases its quotes
MID2=$(curl -s -H "$CKA" $B/api/v1/subjects/$KSID/materials | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).materials.find(m=>m.title.startsWith("Sample 2")).id))')
DEL=$(curl -s -X DELETE -H "$CKA" "${W[@]}" "$B/api/v1/materials/$MID2?concepts=keep")
ok "deleting a source reports what happened to its concepts" "$(echo "$DEL" | jget removedConcepts)" "0"
EV2=$(curl -s -H "$CKA" "$B/api/v1/evidence?conceptId=$TXN")
has "its evidence is now marked as removed" "$EV2" '"state":"source_removed"'
hasnt "and none of its words remain in the evidence" "$EV2" "unit of work"
ok "the concept itself is kept" "$(gq 'g.concepts.some(c=>c.name==="Transaction")')" "true"
ok "B6: no question source of the deleted material keeps a quote, offsets or ids" "$(dbq "select count(*) from assessment_question_sources where state='source_removed' and (quote is not null or char_start is not null or material_id is not null or chunk_id is not null)")" "0"
ok "B6: the questions built only from it are scrubbed and retired" "$(dbq "select (count(*) filter (where content_state='scrubbed' and (prompt<>'' or options is not null or explanation is not null)))::text || '/' || (count(*) filter (where content_state='scrubbed') > 0)::text from assessment_question_versions")" "0/true"
ok "B6: the learner's evidence is untouched by the deletion" "$(dbq "select count(*) from assessment_evidence")" "1"

echo "--- AI learning companion (real HTTP, real pipeline, local simulated engine; no provider is contacted)"
ok "the companion needs a session" "$(code $B/api/v1/subjects/$KSID/companion)" "401"
ok "a conversation cannot be started without the client header (CSRF)" "$(code -X POST -H "$CKA" -H "Origin: $B" -H 'content-type: application/json' -d '{}' $B/api/v1/subjects/$KSID/companion)" "403"
ok "another learner cannot open this subject's companion (404)" "$(code -H "$CKB" $B/api/v1/subjects/$KSID/companion)" "404"
OV=$(curl -s -H "$CKA" $B/api/v1/subjects/$KSID/companion)
ok "the engine is the simulated companion" "$(echo "$OV" | jget engine.kind)" "simulated"
has "and it says it is not an AI model" "$OV" "not an AI model"
ok "only confirmed concepts count as knowledge" "$(echo "$OV" | jget readiness.confirmedConcepts)" "$(gq 'g.concepts.filter(c=>c.reviewStatus==="confirmed").length')"
CV=$(curl -s -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{}' $B/api/v1/subjects/$KSID/companion); CID=$(echo "$CV" | jget id)
ok "a conversation is created" "$(echo "$CV" | jget title)" "New conversation"
ANS=$(curl -s -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{"text":"What is a deadlock?"}' $B/api/v1/conversations/$CID/messages)
has "the answer is based on the learner's own passages" "$ANS" '"grounding":"source"'
has "the passage is quoted word for word" "$ANS" "each wait for a lock held by another"
has "with its source named" "$ANS" "Sample 3: Concurrency control"
has "and labelled as simulated" "$ANS" '"kind":"simulated"'
ok "a question the materials cannot answer says so" "$(curl -s -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{"text":"How does photosynthesis work?"}' $B/api/v1/conversations/$CID/messages | jget messages.1.grounding)" "none"
ok "a follow-up the simulated companion cannot do is refused" "$(code -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{"intent":"analogy"}' $B/api/v1/conversations/$CID/messages)" "400"
ok "unknown fields in a message are refused" "$(code -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{"text":"hi","userId":"x"}' $B/api/v1/conversations/$CID/messages)" "400"
ok "another learner cannot read the conversation (404)" "$(code -H "$CKB" $B/api/v1/conversations/$CID)" "404"
ok "or write to it (404)" "$(code -X POST -H "$CKB" "${W[@]}" -H 'content-type: application/json' -d '{"text":"hello"}' $B/api/v1/conversations/$CID/messages)" "404"
ok "or delete it (404)" "$(code -X DELETE -H "$CKB" "${W[@]}" $B/api/v1/conversations/$CID)" "404"
ok "a malformed conversation id is 404" "$(code -H "$CKA" $B/api/v1/conversations/not-an-id)" "404"
# the learner's own material is searched locally by the simulated companion; no provider exists or is contacted
LCV=$(curl -s -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{}' $B/api/v1/subjects/$LSID/companion); LCID=$(echo "$LCV" | jget id)
LANS=$(curl -s -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{"text":"What is a cache?"}' $B/api/v1/conversations/$LCID/messages)
has "the learner's own note is found by the local companion" "$LANS" "a fast store that keeps recent results"
ok "while AI extraction on the same material is still refused" "$(code -X POST -H "$CKA" "${W[@]}" -H 'content-type: application/json' -d '{}' $B/api/v1/subjects/$LSID/extractions)" "403"
# deleting a source erases what the conversation quoted from it
MID3=$(curl -s -H "$CKA" $B/api/v1/subjects/$KSID/materials | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).materials.find(m=>m.title.startsWith("Sample 3")).id))')
ok "the source material is deleted" "$(code -X DELETE -H "$CKA" "${W[@]}" "$B/api/v1/materials/$MID3?concepts=keep")" "200"
AFTER=$(curl -s -H "$CKA" $B/api/v1/conversations/$CID)
has "the conversation records that its source was removed" "$AFTER" '"state":"source_removed"'
ok "and the source's own quote is erased" "$(echo "$AFTER" | jget messages.1.sources.0.quote)" "null"
ok "the conversation can be deleted" "$(code -X DELETE -H "$CKA" "${W[@]}" $B/api/v1/conversations/$CID)" "204"
ok "and is then gone" "$(code -H "$CKA" $B/api/v1/conversations/$CID)" "404"
stop

echo; echo "=== log hygiene across all runs"
cat /tmp/recallmap-e2e-[1-6].log > /tmp/recallmap-e2e-all.log
echo "  log lines: $(wc -l < /tmp/recallmap-e2e-all.log)"
for secret in "${TOK:-UNSET-TOKEN-1}" "${TOK2:-UNSET-TOKEN-2}" "e2e-secret" "e2e-no-such-literal" "new.user@example.com" "other.user@example.com" "Nia Okafor" "Photosynthesis converts" "lecture-notes" "Mitochondria produce ATP" "lib.a@example.com" "Learner private note" "Atomicity is the guarantee" "A lock, in my own words" "kg.a@example.com"; do [ "$(grep -c -- "$secret" /tmp/recallmap-e2e-all.log)" = "0" ] && echo "  PASS  not in logs: ${secret:0:10}..." || { echo "  FAIL  found in logs: ${secret:0:14}"; FAILS=$((FAILS+1)); }; done
echo; echo "TOTAL FAILURES: $FAILS"; exit $FAILS
