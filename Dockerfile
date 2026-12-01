FROM node:22-alpine

ENV NODE_ENV=production \
    PARIFLOW_BASE_URL=https://pariflow.com

RUN npm install -g @pariflow-market/mcp@0.1.0 \
    && npm cache clean --force

USER node

ENTRYPOINT ["pariflow-agent", "mcp"]
