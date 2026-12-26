const express = require('express');
const cors = require('cors');
const { createCache } = require('./cache');
const { createClient } = require('./rtt');
const { toBoard, toService } = require('./translate');

// Just under the two minutes the frontend waits between refreshes.
const CACHE_MS = 110 * 1000;
// "Refresh now" sends ?fresh=1. However often it is pressed, and by however
// many visitors, each station or train is looked up at most once a minute.
const FRESH_CACHE_MS = 55 * 1000;

// When nothing leaves within the hour, look further ahead. RTT allows windows
// of up to 23 hours 59 minutes, and two of them reach past a public holiday.
const HOUR_MS = 60 * 60 * 1000;
const WINDOW_MINUTES = 23 * 60 + 59;
const WINDOWS = 2;
const MAX_LATER = 20;
const LATER_CACHE_MS = 15 * 60 * 1000;

const createApp = ({ token, baseURL }) => {
  const app = express();
  const request = createClient({ token, baseURL });
  const cached = createCache(CACHE_MS);
  const cachedLater = createCache(LATER_CACHE_MS);

  const findLater = async (code) => {
    let from = Date.now() + HOUR_MS;
    for (let i = 0; i < WINDOWS; i += 1) {
      const { services } = toBoard(
        await request('/gb-nr/location', {
          code,
          timeFrom: new Date(from).toISOString(),
          timeWindow: WINDOW_MINUTES,
        })
      );
      if (services.length > 0) return services.slice(0, MAX_LATER);
      from += WINDOW_MINUTES * 60 * 1000;
    }
    return [];
  };

  const getBoard = async (code) => {
    const board = toBoard(await request('/gb-nr/location', { code }));
    if (board.services.length > 0) return board;
    try {
      const services = await cachedLater(code, () => findLater(code));
      return { ...board, services, later: services.length > 0 };
    } catch (error) {
      // The empty board is still correct, so do not fail the request.
      const reason = error.response?.status || error.message;
      console.error(`Could not look ahead for ${code}: ${reason}`);
      return board;
    }
  };

  app.use(
    cors({
      origin: 'https://realtim-trains-frontend.vercel.app',
    })
  );

  const answer = async (req, res, what, key, load) => {
    if (!token) {
      console.error('RTT_TOKEN is not set');
      return res.status(503).json({ error: 'The train API is not set up' });
    }
    try {
      const data = await cached(key, async () => {
        const result = await load();
        return result && { ...result, fetchedAt: new Date().toISOString() };
      }, req.query.fresh ? FRESH_CACHE_MS : CACHE_MS);
      return data
        ? res.json(data)
        : res.status(404).json({ error: `No such ${what}` });
    } catch (error) {
      const status = error.response?.status;
      // Log the reason only: the full error contains the token.
      console.error(`Could not load ${key}: ${status || error.message}`);
      if (status === 404) {
        return res.status(404).json({ error: `No such ${what}` });
      }
      if (status === 429) {
        const wait = error.response.headers['retry-after'];
        if (wait) res.set('Retry-After', wait);
        return res.status(503).json({ error: 'Too many requests for now' });
      }
      return res.status(502).json({ error: `Could not load this ${what}` });
    }
  };

  app.get('/ping', (req, res) => res.send('Pong'));

  app.get('/search/:station', (req, res) => {
    const code = req.params.station.toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) {
      return res.status(400).json({ error: 'Use a three-letter station code' });
    }
    return answer(req, res, 'station', `station ${code}`, () =>
      getBoard(code)
    );
  });

  app.get('/service/:serviceUid/:year/:month/:day', (req, res) => {
    const { year, month, day } = req.params;
    const identity = req.params.serviceUid.toUpperCase();
    const departureDate = `${year}-${month}-${day}`;
    if (
      !/^[A-Z0-9]{1,12}$/.test(identity) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(departureDate)
    ) {
      return res.status(400).json({ error: 'Use /service/ID/YYYY/MM/DD' });
    }
    return answer(req, res, 'train', `train ${identity} ${departureDate}`, async () =>
      toService(await request('/gb-nr/service', { identity, departureDate }))
    );
  });

  return app;
};

module.exports = { createApp };
