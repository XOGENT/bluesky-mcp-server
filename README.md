# Bluesky MCP Server

A personal, single-user [Model Context Protocol](https://modelcontextprotocol.io/) server for
[Bluesky](https://bsky.app) / [AT Protocol](https://atproto.com), packaged to run as a local
[Docker](https://www.docker.com/products/docker-desktop/) container.

The server gives Claude (or any MCP client) tools to read your timeline and notifications, search
Bluesky, post and reply, like and repost, and follow people — using your account via an app
password.

The endpoint is locked to a single bearer token, so only you (or whichever client you give the
token to) can call it.

## Tools

| Tool | Purpose |
| --- | --- |
| `create_post` | Publish a new post or reply, with optional image attachments. |
| `delete_post` | Delete one of your own posts. |
| `get_timeline` | Fetch your home timeline. |
| `get_notifications` | Likes, replies, mentions, follows, reposts, quotes. |
| `get_post_thread` | Fetch a post with its parent chain and replies. |
| `search_posts` | Keyword search across Bluesky. |
| `search_users` | Find users by handle, name, or description. |
| `get_profile` | Fetch a user's profile with bio, counts, and your relationship to them. |
| `like_post` / `unlike_post` | Like / remove like. |
| `repost` / `unrepost` | Repost / remove repost. |
| `follow_user` / `unfollow_user` | Follow / unfollow by handle or DID. |
| `prepare_upload` / `finalize_upload` | Two-step presigned-URL flow for attaching images to posts. |

### Attaching images to a post

Bluesky stores images as blobs on the user's PDS, not as URLs. To attach images to a post, the
client uploads bytes through this server in three steps:

1. **`prepare_upload`** — call with `filename`, `content_type`, and `size`. Get back a short-lived
   (5-minute) `upload_url` and an `upload_handle`.
2. **PUT the raw bytes** to `upload_url` with header `Content-Type: <content_type>`. No
   Authorization header is needed — the capability is in the signed URL.
3. **`finalize_upload`** — call with the `upload_handle`. Get back a stable `blob_key`.

Then call `create_post` with `images: [{ blob_key, alt }]`. Alt text is required for
accessibility. Up to 4 images per post (Bluesky's limit).

> Staged uploads live on the container's filesystem (a temp directory by default) and are deleted
> once the post is published. They are ephemeral, so no Docker volume is required.

## Setup

### 1. Clone

```bash
git clone <this-repo>
cd bluesky-mcp-server
```

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) running. (To run
without Docker, see [Running without Docker](#running-without-docker) below.)

### 2. Get a Bluesky app password

Go to **https://bsky.app/settings/app-passwords** and create a new app password. Copy it
immediately — you won't see it again.

> ⚠️ Use an **app password**, not your account password. App passwords can be revoked individually
> and are the standard pattern for programmatic access to Bluesky.

### 3. Generate a bearer token

This is the secret that gates access to your MCP endpoint.

```bash
openssl rand -hex 32
```

Store it somewhere safe — Claude Desktop's config will need it.

### 4. Configure environment variables

Copy `.env.example` to `.env` and fill in:

```
BLUESKY_IDENTIFIER=yourhandle.bsky.social
BLUESKY_APP_PASSWORD=xxxx-xxxx-xxxx-xxxx
MCP_BEARER_TOKEN=<the hex string from step 3>
MCP_UPLOAD_SIGNING_SECRET=<another hex string, e.g. `openssl rand -hex 32`>
```

`MCP_UPLOAD_SIGNING_SECRET` is the HMAC key used to sign presigned upload URLs for the image
attachment flow. It is independent of `MCP_BEARER_TOKEN` and should be a separate random secret.

`docker compose` reads this `.env` file automatically. It is git-ignored — keep it out of version
control.

### 5. Build and run the container

```bash
docker compose up --build
```

The MCP endpoint will be available at `http://localhost:8888/mcp`. A health check is at
`http://localhost:8888/healthz`. Press `Ctrl+C` to stop, or run detached with
`docker compose up --build -d`.

To change the published port, edit the `ports` mapping in `docker-compose.yml` (and set
`PUBLIC_URL` to match, so presigned upload URLs point at the right host).

<details>
<summary>Plain <code>docker</code> without Compose</summary>

```bash
docker build -t bluesky-mcp-server .
docker run --rm -p 8888:8888 --env-file .env bluesky-mcp-server
```

</details>

## Connecting Claude Desktop

Claude Desktop talks to MCP servers over stdio. Use the
[`mcp-remote`](https://www.npmjs.com/package/mcp-remote) bridge to connect to this server over
HTTP.

Edit `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) or the equivalent
on Windows:

```json
{
  "mcpServers": {
    "bluesky": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://localhost:8888/mcp",
        "--header",
        "Authorization: Bearer YOUR_BEARER_TOKEN"
      ]
    }
  }
}
```

Restart Claude Desktop. The Bluesky tools should appear in the tools menu (🔌 icon). The container
must be running for the tools to work.

> The bearer token sits in plaintext in this config file. Treat the file like any other secret on
> your machine. Revoke and regenerate the token if you suspect it has leaked — set a new
> `MCP_BEARER_TOKEN` in `.env`, restart the container, and update Claude's config.

## Running without Docker

The container just runs the server with [`tsx`](https://tsx.is). You can do the same directly:

```bash
npm install
cp .env.example .env   # then fill it in
npm start              # or: npm run dev  (restarts on file changes)
```

The server reads the same environment variables and listens on `http://localhost:8888/mcp`.

## Safety guard

The `create_post` tool's description instructs Claude to show you the exact post text and wait for
explicit confirmation before publishing. This is a soft guard at the model level, not a hard
guarantee. If Claude is misbehaving, revoke its app password at
**bsky.app/settings/app-passwords**.

## Configuration reference

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `BLUESKY_IDENTIFIER` | ✅ | — | Your handle or DID. |
| `BLUESKY_APP_PASSWORD` | ✅ | — | Bluesky app password. |
| `MCP_BEARER_TOKEN` | ✅ | — | Secret gating the `/mcp` endpoint. |
| `MCP_UPLOAD_SIGNING_SECRET` | ✅ | — | HMAC key for presigned upload URLs. |
| `BLUESKY_SERVICE` | | `https://bsky.social` | Override the PDS service URL. |
| `PORT` | | `8888` | Port the server binds inside the container. |
| `PUBLIC_URL` | | `http://localhost:$PORT` | Base URL used to build presigned upload URLs. |
| `UPLOAD_DIR` | | OS temp dir | Where in-flight uploads are staged. |

## Project layout

```
Dockerfile               # Node 22 image; runs the server via tsx
docker-compose.yml       # One-command local run, reads .env, publishes 8888
public/
  index.html             # Static landing page
src/
  index.ts               # HTTP server — routes /mcp, /mcp/upload/:token, /healthz
  config.ts              # Environment-derived configuration
  bluesky.ts             # AtpAgent singleton, URI/handle resolution helpers
  uploads.ts             # Filesystem staging store for in-flight image uploads
  mcp/
    bearer.ts            # Constant-time bearer-token check
    server.ts            # Builds a low-level MCP Server, registers tools/list + tools/call
    tools.ts             # Plain registry of Bluesky tool definitions
    upload-tokens.ts     # HMAC-SHA256 signed tokens for presigned uploads
```

The server uses the official MCP SDK's `StreamableHTTPServerTransport` in stateless
mode (`sessionIdGenerator: undefined`, `enableJsonResponse: true`), driven directly by Node's
`http` server. A fresh server + transport is created per request — no session state. Note that the
transport requires the client's `Accept` header to list **both** `application/json` and
`text/event-stream`, or it answers `406 Not Acceptable`.

## License

MIT
