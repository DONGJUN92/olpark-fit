FROM node:22-alpine

WORKDIR /app

# Copy application source & verified snapshot data (zero external npm deps)
COPY package.json server.js index.html styles.css app.js ./
COPY data ./data

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4173

EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4173/api/health || exit 1

CMD ["node", "server.js"]
