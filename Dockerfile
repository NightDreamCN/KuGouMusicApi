FROM node:22-alpine AS build
RUN npm install -g pnpm@10.12.1
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm run build

FROM alpine:3.22 AS txiki
RUN apk add --no-cache build-base cmake libffi-dev git
WORKDIR /src
RUN git clone --branch v26.11.0 --depth 1 --recurse-submodules --shallow-submodules https://github.com/saghul/txiki.js.git . \
    && make

FROM alpine:3.22
RUN apk add --no-cache ca-certificates libstdc++ libffi tini
COPY --from=txiki /src/build/tjs /usr/local/bin/tjs
WORKDIR /app
COPY --from=build /app/dist ./dist
RUN adduser -D -H -u 10001 appuser
USER appuser
EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["tjs", "serve", "dist/index.js", "-p", "3000"]
