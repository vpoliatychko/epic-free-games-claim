FROM node:24-bookworm
WORKDIR /app
COPY LICENSE .
COPY wxt-dev-wxt ./wxt-dev-wxt
WORKDIR /app/wxt-dev-wxt
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers
RUN npm ci --no-audit --no-fund && npm run build && \
    mv dist/chrome-mv3 ../extension && \
    ./node_modules/.bin/playwright install --with-deps --no-shell chromium && \
    mkdir /data && chown node:node /data
WORKDIR /app
RUN apt-get update && apt-get install --no-install-recommends -y tigervnc-standalone-server novnc && \
    mkdir -p /tmp/.X11-unix && chmod 1777 /tmp/.X11-unix && rm -rf /var/lib/apt/lists/*
COPY server/package*.json ./server/
RUN npm ci --prefix server --omit=dev
COPY server ./server
RUN mkdir -p /vault /ipc /wake && for i in $(seq 1 100); do mkdir -p /channels/$i; done && chown node:node /data /vault /ipc /wake /channels/* && node server/prepare.mjs extension && \
    dpkg-query -W -f='{"version":"${Version}"}' novnc > /usr/share/novnc/package.json
USER node
CMD ["node","server/bot.mjs"]
