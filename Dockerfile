FROM node:24-alpine@sha256:d8d97e479cdc64f052f81f129362168717c59783ade8dcc1abd22e1cca8dbd7c
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3080
COPY --chown=node:node package.json server.mjs notifier.mjs media.mjs community.mjs chatbot.mjs hospitals.mjs supabase-profile.mjs food-radius.mjs owners.mjs ./
COPY --chown=node:node public ./public
USER node
EXPOSE 3080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.mjs"]
