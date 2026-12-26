# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# First-party derived candidate; this is not the unchanged vendor image.
FROM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS native-tools
RUN apk add --no-cache git
COPY ops/native-components /native-recipes
RUN sh /native-recipes/build.sh gosu-1.20

FROM postgres:18.7-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5
RUN apk add --no-cache --upgrade 'brotli-libs>=1.2.1-r0' 'krb5-libs>=1.22.3-r0' 'libcurl>=8.23.0-r0' 'libxslt>=1.1.43-r4' 'busybox>=1.37.0-r32' 'busybox-binsh>=1.37.0-r32' 'ssl_client>=1.37.0-r32'
COPY --from=native-tools /out/gosu /usr/local/bin/gosu
COPY --from=native-tools /out/notices/ /usr/local/share/native-notices/gosu/
RUN gosu --version | grep '1.20' \
 && test "$(gosu postgres id -u)" = "$(id -u postgres)"
# ENTRYPOINT, CMD, PGDATA, postgres UID/GID and volume declaration are inherited.
