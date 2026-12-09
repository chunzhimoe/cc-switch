FROM node:24-slim
WORKDIR /app
COPY schema.sql ./
COPY src/index.ts ./src/index.ts
COPY server/node-server.mjs ./server/node-server.mjs
ENV PORT=8080
ENV SQLITE_PATH=/data/agy-family.db
EXPOSE 8080
CMD ["node", "server/node-server.mjs"]
