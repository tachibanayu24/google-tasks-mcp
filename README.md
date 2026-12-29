# google-tasks-mcp

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Runs on Cloudflare Workers](https://img.shields.io/badge/runs%20on-Cloudflare%20Workers-F38020)
![Transport: Streamable HTTP](https://img.shields.io/badge/MCP-Streamable%20HTTP-black)

Read and edit your Google Tasks from Claude, through a remote MCP server you host on your own Cloudflare account.

Ask Claude what is due this week, have it add a task to a list, or tell it something is done. Because the server is remote, you add it to Claude once by URL and nothing has to run on your computer.

## Features

- **Tasks from start to finish.** Create, edit, complete, reopen, reorder, move and delete tasks, with notes, due dates and subtasks.
- **Lists too.** Create, rename and delete task lists, or move a task from one list to another.
- **Finished work stays findable.** Clearing completed tasks hides them instead of deleting them, and a separate tool still lists them.
- **Errors Claude can act on.** An unknown ID, an expired login or a rate limit comes back with a hint about what to do next.
- **Runs on your accounts.** You use your own Google OAuth client and your own Cloudflare Worker. There is no shared service in between.

## Tools

The server registers 15 tools. Wherever `taskListId` is optional, leaving it out means your default list.

### Tasks

| Tool | What it does | Arguments (**required**) |
|---|---|---|
| `list_tasks` | Lists tasks, optionally filtered by due date or last update | `taskListId`, `dueMin`, `dueMax`, `updatedMin`, `showCompleted`, `showHidden`, `showDeleted`, `maxResults`, `pageToken` |
| `list_completed` | Lists completed tasks only, hidden ones included, optionally within a completion period | `taskListId`, `completedMin`, `completedMax`, `maxResults`, `pageToken` |
| `get_task` | Gets one task | **`taskId`**, `taskListId` |
| `create_task` | Creates a task, or a subtask when `parent` is given | **`title`**, `taskListId`, `notes`, `due`, `parent`, `previous` |
| `update_task` | Changes the title, notes or due date (`due: null` removes it), and leaves other fields as they are | **`taskId`**, `taskListId`, `title`, `notes`, `due` |
| `complete_task` | Marks a task completed | **`taskId`**, `taskListId` |
| `uncomplete_task` | Reopens a completed task | **`taskId`**, `taskListId` |
| `move_task` | Reorders a task, nests it under another, or moves it to another list | **`taskId`**, `taskListId`, `parent`, `previous`, `destinationTasklist` |
| `delete_task` | Deletes a task permanently | **`taskId`**, `taskListId` |
| `clear_completed` | Hides all completed tasks in a list | `taskListId` |

### Task lists

| Tool | What it does | Arguments (**required**) |
|---|---|---|
| `list_tasklists` | Lists your task lists and their IDs | none |
| `get_tasklist` | Gets one list | **`taskListId`** |
| `create_tasklist` | Creates a list | **`title`** |
| `update_tasklist` | Renames a list | **`taskListId`**, **`title`** |
| `delete_tasklist` | Deletes a list and every task in it, permanently | **`taskListId`** |

## Set up

You need a Google account, a Cloudflare account, Node.js 20.3 or later, and pnpm.

### 1. Get the code

```sh
git clone https://github.com/tachibanayu24/google-tasks-mcp.git
cd google-tasks-mcp
pnpm install
```

### 2. Create a Google OAuth client

In the [Google Cloud console](https://console.cloud.google.com/), in a project of your own:

1. Enable the [Google Tasks API](https://console.cloud.google.com/apis/library/tasks.googleapis.com).
2. Configure the OAuth consent screen. For an External app, set the publishing status to **In production**. While it is **Testing**, Google [expires the refresh token after 7 days](https://developers.google.com/identity/protocols/oauth2#expiration) and you would have to sign in again every week.
3. Create an OAuth client ID of type **Desktop app**, and keep its client ID and client secret. There is no redirect URI to register.

Google may show an "unverified app" warning when you sign in, because the app is your own and hasn't been through its review.

### 3. Configure the Worker

```sh
cp wrangler.toml.example wrangler.toml
pnpm wrangler login
pnpm wrangler kv namespace create google-tasks-mcp-TOKENS
```

Edit `wrangler.toml` (it is ignored by Git):

- Replace `<your-tokens-namespace-id>` with the ID the last command printed. If Wrangler offers to add the namespace to the file for you, decline, since the template already has the entry.
- Check that `ALLOWED_CIDRS` still matches the outbound ranges [Anthropic publishes](https://platform.claude.com/docs/en/api/ip-addresses). Separate ranges with commas. If any of them is malformed, the server refuses every request.
- Leave `invocation_logs = false` as it is. Those logs would record the server's URL, which contains the secret.

Generate a secret for the server's URL and note it down, then store all three secrets. Each `secret put` asks for its value, and the first one offers to create the Worker: accept.

```sh
openssl rand -hex 32                          # use this as MCP_SHARED_SECRET
pnpm wrangler secret put GOOGLE_CLIENT_ID
pnpm wrangler secret put GOOGLE_CLIENT_SECRET
pnpm wrangler secret put MCP_SHARED_SECRET
```

Avoid a base64 secret: it can contain `/`, which breaks the URL.

### 4. Sign in to Google

```sh
export GOOGLE_CLIENT_ID="<client ID>"
export GOOGLE_CLIENT_SECRET="<client secret>"
pnpm run setup:google-tasks
```

Your browser opens Google's consent page. After you approve, the script writes the tokens to temporary files that only you can read, and prints four commands. The first three store the tokens in your KV namespace. Once they have succeeded, run the last one to delete the files.

### 5. Deploy and connect Claude

```sh
pnpm run deploy
```

[Add a custom connector](https://claude.com/docs/connectors/custom/add-unlisted) in Claude with this URL, and choose **No sign-in** if asked how to sign in:

```
https://<your-worker-host>/mcp/<MCP_SHARED_SECRET>
```

`<your-worker-host>` is the address the deploy command printed. To check that the Worker is up, open `https://<your-worker-host>/health`.

### If Google access stops working

When Claude reports that the token refresh failed, repeat step 4. You don't need to deploy again. If it happens every week, check the publishing status in step 2.

## How it works

```mermaid
flowchart LR
  CL["Claude"] -- "POST /mcp/:secret" --> G
  subgraph CF["Your Cloudflare Worker"]
    G["Access check<br/>secret + IP range"] --> M["MCP server<br/>15 tools"]
    M --> C["Google Tasks client"]
    C <--> KV[("KV: tokens")]
  end
  C -- "HTTPS" --> GT["Google Tasks API"]
  S["Setup script<br/>on your computer"] -. "tokens, stored once by you" .-> KV
```

- **Access.** A request must carry the secret in its path and come from an address in `ALLOWED_CIDRS`. Anything else gets the same 403, whichever check failed; the reason goes only to the Worker's log. The addresses are shared by all of Anthropic's customers, so the secret is what keeps others out. Treat the whole URL as a password.
- **Google login.** You sign in once, on your computer, using the authorization code flow with PKCE. The Worker never shows a login page. The only scope requested is `https://www.googleapis.com/auth/tasks`.
- **Tokens.** The access token, refresh token and expiry time are kept in Workers KV. The Worker renews the access token when less than a minute of it is left, or when Google rejects it.
- **Rate limits.** When Google answers 429, the Worker waits as long as it is told to (30 seconds at most) and makes up to three attempts in all.

## Limitations

- **One Google account per deployment.** Everyone who has the URL works with the same tasks.
- **Claude's servers only, by default.** A client that connects from your own machine is refused unless you add its IPv4 address to `ALLOWED_CIDRS`. IPv6 addresses are not supported.
- **Due dates have no time.** Google Tasks keeps only the date. A timestamp is accepted too, and its date is used as written: `2026-05-01T08:00:00+09:00` is due on May 1.
- **Pages of `list_completed` can be short.** Google can't leave open tasks out, so the server removes them after fetching each page. Follow `nextPageToken` to get the rest.
- **Tasks completed in Google's own apps** are [hidden from `list_tasks`](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks/list) unless `showHidden` is set. `list_completed` includes them.
- **Recurring and assigned tasks.** There is no way to set a recurrence, tasks assigned to you from Docs or Chat aren't listed, and Google doesn't let either kind be a subtask.

## Development

```sh
pnpm test        # Vitest
pnpm typecheck   # tsc
pnpm lint        # Biome
pnpm format      # Biome, writes changes
pnpm dev         # local server on http://localhost:8787
```

To call the local server, create `wrangler.toml` as in step 3 and put `MCP_SHARED_SECRET=dev-secret` in `.dev.vars` (ignored by Git). Then send an allowed address in the header:

```sh
curl http://localhost:8787/mcp/dev-secret \
  -H 'CF-Connecting-IP: 160.79.104.1' \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

Listing the tools works without Google credentials; calling them doesn't.

```
src/auth/        access check: secret and IP range
src/tools/       the MCP tools
src/providers/   Google Tasks API client and token refresh
src/lib/         dates, errors, retry
scripts/         the Google sign-in script
```

## Related

[google-tasks-client](https://github.com/tachibanayu24/google-tasks-client) puts Google Tasks in the macOS menu bar.

## License

[MIT](LICENSE)
