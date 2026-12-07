FROM node:22-alpine

WORKDIR /app

ENV NODE_ENV=production \
    PORT=8787 \
    SENA_FREE_MONTHLY_LIMIT=100 \
    SENA_FREE_DAILY_LIMIT=25 \
    SENA_MONTHLY_BUDGET_RMB=500

COPY package.json gatewayCore.mjs server.mjs verify_deployment.mjs ./

USER node

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://localhost:' + (process.env.PORT || 8787) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.mjs"]
