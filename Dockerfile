FROM nginxinc/nginx-unprivileged:stable-alpine-slim
LABEL org.opencontainers.image.title="Filigrane-local" \
      org.opencontainers.image.description="Filigrane et masquage de documents, entièrement dans le navigateur" \
      org.opencontainers.image.source="https://github.com/Olivier-SGO/filigrane-local" \
      org.opencontainers.image.licenses="MIT"
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY Filigrane-local.html LICENCES-TIERCES.txt LICENSE /usr/share/nginx/html/
RUN ["nginx", "-t"]
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=5s --start-period=5s CMD wget -qO /dev/null http://127.0.0.1:8080/sante || exit 1
