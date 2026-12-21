# Build context is the verified release directory. Supply a JRE 21 image by digest.
ARG RUNTIME
FROM ${RUNTIME}
WORKDIR /srv/shuyu
COPY api.jar ./api.jar
USER 10001:10001
ENTRYPOINT ["java","-jar","api.jar"]
