# Train Radar backend

Passes UK train data from [Realtime Trains](https://www.realtimetrains.co.uk) to the [Train Radar](https://realtim-trains-frontend.vercel.app) site. It keeps the API token off the browser, turns the API's format into the one the site uses, and shares each answer for just under two minutes to stay inside the request limit.

## Setup

1. Request a token at https://api-portal.rtt.io. Refresh tokens and long-life access tokens both work.
2. Copy `.env.example` to `.env` and set `RTT_TOKEN`. On a host such as Render, set it as an environment variable.
3. Run `npm install`, then `npm start` (or `npm run dev` to restart on changes).

`npm test` runs the tests against a stand-in for the API, so it needs no token.

## Routes

| Route | Returns |
|---|---|
| `/search/:station` | Departures in the next hour, e.g. `/search/EUS`. If there are none, the next ones within two days, with `later: true` |
| `/service/:id/:year/:month/:day` | One train and its stops |
| `/ping` | `Pong` |

Add `?fresh=1` to ask for an answer less than a minute old.

Only the live site can call these from a browser. To allow another address, change `origin` in `app.js`.
