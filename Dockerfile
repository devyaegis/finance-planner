# Surplus: Discord bot + web app. Used by Render and by docker compose on your own PC.
FROM node:22-slim
WORKDIR /app
COPY index.html ./
COPY css ./css
COPY js ./js
COPY fonts ./fonts
COPY bot/package.json bot/package-lock.json ./bot/
RUN cd bot && npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY bot/index.js bot/bot.js bot/setup.js ./bot/
COPY bot/lib ./bot/lib
WORKDIR /app/bot
# HOME=/tmp so it also runs as your own user id (docker compose sets `user:`), with
# files in your data folder owned by you. Render runs it as root, which also works.
ENV NODE_ENV=production DATA_FILE=/data/store.json PORT=8787 HOME=/tmp IN_DOCKER=1
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=60s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "index.js"]
