# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
FROM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS native
RUN apk add --no-cache git
COPY ops/cloudflared /recipes
RUN sh /recipes/build.sh

# Reuse the current pinned publisher trust bundle, without shipping Node or its OS.
FROM node:24.24.0-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS certificates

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
