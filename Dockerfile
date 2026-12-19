FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server.js game.js content.js deezer.js ./
COPY content ./content
COPY public ./public
# Les données (réglages, photos, MP3, questions perso) vivent dans un volume.
RUN mkdir -p /data && chown -R node:node /data /app
USER node
ENV PORT=8090 DATA_DIR=/data
EXPOSE 8090
VOLUME /data
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:8090/api/meta >/dev/null || exit 1
CMD ["node", "server.js"]
