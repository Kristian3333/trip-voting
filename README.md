# Trip Vote

A small STAR-voting website for six friends choosing between:

- Tenerife
- Sicily
- Yugoslavia

Voters: Kristian, Jose, Ekin, Carlos, Liam, and Allard.

Each person opens the same public Vercel link, selects their name, and scores all
three destinations from 0 to 5. Submitted names are locked. Results remain
hidden until all six ballots have been submitted.

## Deploy to Vercel

### 1. Put these files in a Git repository

Create a new GitHub repository, upload the contents of this folder, and import
that repository at https://vercel.com/new.

Vercel should detect it as an “Other” project. Leave the build command and
output directory empty.

### 2. Add shared storage

In the Vercel project:

1. Open **Storage** or **Marketplace**.
2. Add an **Upstash Redis** database and connect it to this project.
3. Check that the project received these environment variables:
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`
4. Redeploy the project after connecting the database.

Some Vercel integrations instead provide `KV_REST_API_URL` and
`KV_REST_API_TOKEN`; the included API supports those names too.

### 3. Share the generated Vercel URL

Each person can vote once. The final person to submit will immediately see the
result; everyone else will see it when their page refreshes or polls again.

## Starting a completely new vote

The ballots use the Redis key `trip-vote:2026:ballots`, and the final result
uses `trip-vote:2026:result`. Delete both keys in the Upstash console to reset
the same deployment for another round.

## Voting rule

The two destinations with the highest total scores enter an automatic runoff.
Each ballot supports whichever finalist it scored higher; equal scores abstain.

Ties are resolved in this order:

1. Higher original score
2. Fewer scores of 0 or 1
3. More scores of 3, 4, or 5
4. Most 5s, then most 4s, then most 3s
5. A random draw stored with the final result

## Privacy note

The public page reveals which names have voted, but not their scores. This is a
lightweight friends’ poll, not an authenticated election: anyone with the link
could select any name that has not yet voted.
