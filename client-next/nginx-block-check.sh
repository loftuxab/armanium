#!/bin/sh
# Checks that nginx itself refuses every path Tomcat could resolve to the Solr
# tracking API, and that legitimate API paths still reach Alfresco.
# Usage: sh nginx-block-check.sh [base-url]   (default http://localhost:8082)
# nginx's own 403 body contains "<center>nginx"; Tomcat's contains "HTTP Status".
base=${1:-http://localhost:8082}
fail=0

# probe <expectation> <method> <path>
#   expectation: nginx403 = refused by nginx; reach = answered by Alfresco/Tomcat
probe() {
  out=$(curl -s --path-as-is -X "$2" -w '\n%{http_code}' "$base$3")
  code=${out##*
}
  case $out in
    *'<center>nginx'*) who=nginx ;;
    *'HTTP Status'*) who=tomcat ;;
    *) who=alfresco ;;
  esac
  if [ "$1" = nginx403 ]; then
    [ "$who" = nginx ] && [ "$code" = 403 ] && ok=OK || ok=FAIL
  else
    [ "$who" != nginx ] && [ "$code" != 403 ] && [ "$code" != 000 ] && ok=OK || ok=FAIL
  fi
  [ "$ok" = OK ] || fail=1
  printf '%-4s %-9s %s %s -> %s %s\n' "$ok" "$1" "$2" "$3" "$code" "$who"
}

# Group 1: used to reach Tomcat, must be refused by nginx
# Group 2: canonical and already-blocked variants, must stay blocked
for p in \
  '/repository/service;x/api/solr/aclchangesets' '/repository/s;x/api/solr/a' \
  '/repository/service/;x/api/solr/a' '/repository/service/api;x/solr/a' \
  /repository/service%3Bx/api/solr/a /repository/service/api%3Bx/solr/a \
  '/repository/x/..;/service/api/solr/a' '/repository/service/x/..;/api/solr/a' \
  '/repository/service/api/..;/api/solr/a' '/repository/service/api/x/..;/solr/a' \
  /repository/SERVICE/api/solr/a /repository/Service/API/Solr/a /repository/WCS/api/solr/a \
  /repository/service/api/solr/a /repository/s/api/solr/a /repository/wcservice/api/solr/a \
  /repository/wcs/api/solr/a '/repository/service/api/solr;x/y' /repository//service/api/solr/a \
  /repository/service/./api/solr/a /repository/service/x/../api/solr/a \
  /repository/service/api%2Fsolr/a /repository/service/api/solr%3Bx/a
do probe nginx403 GET "$p"; done

# Group 3: must keep working through the proxy
probe reach GET /repository/api/-default-/public/alfresco/versions/1/probes/-ready-
probe reach GET /repository/api/-default-/public/alfresco/versions/1/nodes/-root-
probe reach GET /repository/service/api/server
probe reach POST /repository/api/-default-/public/search/versions/1/search
probe reach GET /repository/api/-default-/public/alfresco/versions/1/nodes/solr
probe reach GET /repository/api/-default-/public/alfresco/versions/1/nodes/x/children/solr.txt

[ "$fail" = 0 ] && echo "ALL OK" || echo "FAILURES"
exit "$fail"
