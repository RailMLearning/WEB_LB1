FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY --chown=node:node realtime/*.js ./realtime/
RUN mkdir -p /data && chown node:node /data && chmod 700 /data
ENV NODE_ENV=production REALTIME_DATA_DIR=/data REALTIME_HOST=0.0.0.0
USER node
EXPOSE 8090
CMD ["node", "realtime/index.js"]
