FROM node:26-alpine3.24

WORKDIR /services

COPY package*.json ./

COPY index.js ./

ENV PORT 8888

HEALTHCHECK --interval=10s CMD wget -qO- http://localhost:8888/health || exit 1

USER node

CMD ["node", "index.js"]
