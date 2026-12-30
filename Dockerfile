# Sales Suite: the server with its pages, and the AI connection.
FROM node:24-slim AS build
WORKDIR /src
COPY . .
RUN npm ci --no-audit --no-fund
RUN npm run build
# The AI connection is copied when this build made one.
RUN mkdir -p /out && cp -r dist/server dist/web /out/ && if [ -f dist/mcp.mjs ]; then cp dist/mcp.mjs /out/; fi && cp LICENSE /out/

FROM node:24-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4620 DATA_FOLDER=/data
WORKDIR /app
COPY --from=build /out/ ./
RUN mkdir /data /backups && chown node:node /data /backups
USER node
VOLUME /data
EXPOSE 4620
HEALTHCHECK --interval=10s --timeout=5s --start-period=90s --retries=6 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server/server.mjs"]
