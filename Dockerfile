FROM node:22-alpine

WORKDIR /app

ENV NODE_ENV=production \
    PARIFLOW_BASE_URL=https://pariflow.com

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src

USER node

ENTRYPOINT ["node", "/app/src/pariflow-agent.mjs", "mcp"]
