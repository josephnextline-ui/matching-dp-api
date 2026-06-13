# Matching PFP Pairs API

Free-hosted Node.js API serving 36 matching profile-picture pairs plus two
message blocks per pair:

| Field           | Who writes it                                                |
| --------------- | ------------------------------------------------------------ |
| `owner_message` | You. Edit `data/owner_messages.json` on GitHub.              |
| `user_message`  | Your frontend. POSTs to `/pair/:id/message`, server commits  |
|                 | to `data/user_messages.json` via the GitHub API.             |

Frontend writes commit with `[skip render]` in the message, so Render does
**not** redeploy on every write.

## Endpoints

| Method | Path                       | What                                  |
| ------ | -------------------------- | ------------------------------------- |
| GET    | `/pair?id=1..36`           | One pair + both messages + image URLs |
| GET    | `/random`                  | Random pair                           |
| GET    | `/pairs`                   | All 36                                |
| POST   | `/pair/:id/message`        | Overwrite `user_message` (body: `{message}`) |
| PUT    | `/pair/:id/message`        | Same as POST                          |
| DELETE | `/pair/:id/message`        | Clear `user_message`                  |
| POST   | `/admin/refresh`           | Force re-pull JSON files from GitHub  |
| GET    | `/health`                  | Status                                |
| GET    | `/images/pair{id}_f.jpg`   | Female image                          |
| GET    | `/images/pair{id}_m.jpg`   | Male image                            |

## Setup (one-time, ~10 minutes)

### 1) Create the GitHub repo

1. Create a new **private** (or public) repo on github.com, e.g. `pfp-pairs-api`.
2. Push all the files in this folder to it:
   ```
   git init
   git add .
   git commit -m "init"
   git branch -M main
   git remote add origin git@github.com:<you>/pfp-pairs-api.git
   git push -u origin main
   ```
   Or: drag-and-drop upload the zip contents via github.com.

### 2) Create a fine-grained Personal Access Token

1. github.com → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → **Generate new token**.
2. Repository access: **Only select repositories** → pick your new repo.
3. Permissions → Repository → **Contents: Read and write**.
4. Generate, copy the token (starts with `github_pat_...`). You'll paste it into Render.

### 3) Deploy on Render

1. Go to https://render.com → **New +** → **Web Service** → connect your GitHub repo.
2. Render auto-detects `render.yaml`. Click **Apply**. Plan: **Free**.
3. Fill the env vars when prompted:
   - `GITHUB_OWNER`   → your GitHub username
   - `GITHUB_REPO`    → `pfp-pairs-api` (or whatever you named it)
   - `GITHUB_BRANCH`  → `main`
   - `GITHUB_TOKEN`   → paste the fine-grained PAT
   - `PUBLIC_BASE_URL` → leave blank for now; after first deploy fill with your `https://<service>.onrender.com`
4. First deploy takes ~2 min. Visit the URL → you should see the docs page.
5. (Optional) Edit the service → set `PUBLIC_BASE_URL` to the live URL so the `female.url` / `male.url` fields use it explicitly. Re-deploy.

That's it. Free Render web service + free GitHub storage. No card, no DB.

## Editing owner_messages

Open `data/owner_messages.json` on github.com, click the pencil icon, edit
any value, commit. Render auto-deploys; on cold start the new file is loaded.
Want it instant without redeploy? Hit `POST /admin/refresh`.

## Editing user_messages from your frontend

```js
await fetch('https://YOUR-APP.onrender.com/pair/7/message', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ message: 'your text here' })
});
```

The server immediately reflects the change in memory and commits to GitHub
in the background. The commit message includes `[skip render]` so Render
won't redeploy.

## Notes / limits

- Render free tier sleeps after 15 minutes of inactivity. First request after
  sleep takes ~30s.
- GitHub API limit on a single PAT: 5,000 writes/hour — plenty for personal use.
- Images live in `public/images/` and are served as static files, cached for 7 days.
