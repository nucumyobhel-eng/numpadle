# Nokia speedrun

A one-minute typing test on a retro phone keypad, with a shared leaderboard (Today and All time).

- `index.html`: the whole game (no build step)
- `api/scores.js`: Vercel serverless function that saves and lists scores
- Storage: Upstash Redis (free tier), connected through Vercel

## Deploy (about 5 minutes)

1. **Put the files on GitHub.** Create a new repository (for example `nokia-speedrun`), then use
   *Add file → Upload files* and drag in everything from this folder, including the `api` folder.
2. **Import into Vercel.** On vercel.com: *Add New → Project*, pick the repository, leave the
   framework as *Other*, and click *Deploy*. The game works now, but the leaderboard says it is offline.
3. **Add the database.** In the Vercel project, open the *Storage* tab, choose *Upstash for Redis*
   (free plan), create it, and connect it to this project for all environments. This sets
   `KV_REST_API_URL` and `KV_REST_API_TOKEN` automatically.
4. **Redeploy** (*Deployments* → the latest one → *Redeploy*) so the function picks up the database.

Optional: add an environment variable `SCORE_SECRET` with any long random text. It signs the
start-of-test tokens; without it the database token is used.

## How scores are checked

- When a test starts, the page asks the server for a signed token. A score is only accepted if
  that token is at least 58 seconds old, so nobody can post a score without sitting through a minute.
- Scores must be 1 to 250 wpm; names are 2 to 16 letters, numbers, spaces, `_ . -`.
- Each name keeps its best score per board. At most 6 submissions per minute from one address.
- The Today board uses Philippine time (UTC+8) and clears itself after 3 days.

This stops casual cheating, not a determined programmer, which is normal for a game like this.
