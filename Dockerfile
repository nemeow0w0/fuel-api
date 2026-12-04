FROM node:26-alpine3.24
RUN apk upgrade --no-cache

WORKDIR /services

COPY package*.json ./
RUN npm ci --omit=dev && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

COPY index.js ./

ENV PORT=8888
ENV HOST=0.0.0.0

HEALTHCHECK --interval=10s CMD wget -qO- http://127.0.0.1:8888/health || exit 1

USER node

CMD ["node", "index.js"]
