FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY --chown=node:node realtime/*.js ./realtime/
COPY --chown=node:node realtime/rag/*.js ./realtime/rag/
RUN mkdir -p /data /app/rag-data && chown node:node /data /app/rag-data && chmod 700 /data
ENV NODE_ENV=production REALTIME_DATA_DIR=/data REALTIME_HOST=0.0.0.0
USER node
EXPOSE 8090
CMD ["node", "realtime/index.js"]
