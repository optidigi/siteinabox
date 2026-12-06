# syntax=docker/dockerfile:1.28.0@sha256:bb22d9815c728170f72750f4e5b0d672e06176142e1d602c7e66c050100b7e5b
FROM golang:1.27.4-alpine@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 AS native
RUN apk add --no-cache git
COPY ops/cloudflared /recipes
RUN sh /recipes/build.sh

# Reuse the current pinned publisher trust bundle, without shipping Node or its OS.
FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS certificates

FROM scratch AS runtime
COPY --from=native /out/cloudflared /usr/local/bin/cloudflared
COPY --from=native /out/notices/ /usr/local/share/cloudflared/notices/
COPY --from=native --chown=1000:1000 /out/tmp/ /tmp/
COPY --from=certificates /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
ENV PATH=/usr/local/bin SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt HOME=/tmp
USER 1000:1000
ENTRYPOINT ["/usr/local/bin/cloudflared", "--no-autoupdate"]

FROM runtime AS trust-proof
COPY --from=native /out/Test-Trust /test-trust
RUN ["/test-trust"]

FROM runtime
COPY --from=trust-proof /tmp/trust-proof.json /usr/local/share/cloudflared/trust-proof.json
