# syntax=docker/dockerfile:1.28.0@sha256:bb22d9815c728170f72750f4e5b0d672e06176142e1d602c7e66c050100b7e5b
# The official image with two changes; see docs/runbooks/image-publication.md#database-image.
# The tag names the Alpine release on purpose: Alpine carries ICU and musl, which define text sorting
# and so the order inside existing indexes. Move PostgreSQL or Alpine only as a planned database release.
FROM postgres:18.7-alpine3.24@sha256:35e905948140421ac0f2eb620a4c387d3d9de12d20e6654f14917dbd2851e0df
RUN apk add --no-cache --upgrade 'brotli-libs>=1.2.1-r0' 'krb5-libs>=1.22.3-r0' 'libcurl>=8.23.0-r0' 'libxslt>=1.1.43-r4' 'busybox>=1.37.0-r32' 'busybox-binsh>=1.37.0-r32' 'ssl_client>=1.37.0-r32'
# The bundled gosu is built with an outdated Go. The entrypoint only runs `gosu postgres <command>`,
# which Alpine's su-exec does the same way. Delete and link at different paths: a link over the old file
# leaves no deletion mark in the image layers, and scanners then still report the old program.
RUN apk add --no-cache su-exec \
 && rm /usr/local/bin/gosu \
 && ln -s /sbin/su-exec /usr/bin/gosu \
 && test "$(gosu postgres id -u):$(gosu postgres id -g)" = "$(id -u postgres):$(id -g postgres)"
