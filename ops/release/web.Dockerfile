# Supply a Node 24 image by digest. Share loopback with the API and TLS gateway.
ARG RUNTIME
FROM ${RUNTIME}
WORKDIR /srv/shuyu
COPY web/ ./web/
USER 10002:10002
ENV NITRO_HOST=127.0.0.1 NITRO_PORT=3000 NUXT_API_ORIGIN=http://127.0.0.1:18080
ENTRYPOINT ["node","web/server/index.mjs"]
