const express = require('express');
const cors = require('cors');
const { createCache } = require('./cache');
const { createClient } = require('./rtt');
const { toBoard, toService } = require('./translate');

// Just under the two minutes the frontend waits between refreshes.
const CACHE_MS = 110 * 1000;

const createApp = ({ token, baseURL }) => {
  const app = express();
  const request = createClient({ token, baseURL });
  const cached = createCache(CACHE_MS);

  app.use(
    cors({
      origin: 'https://realtim-trains-frontend.vercel.app',
    })
  );

  const answer = async (res, what, key, load) => {
    if (!token) {
      console.error('RTT_TOKEN is not set');
      return res.status(503).json({ error: 'The train API is not set up' });
    }
    try {
      const data = await cached(key, async () => {
        const result = await load();
        return result && { ...result, fetchedAt: new Date().toISOString() };
      });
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
    return answer(res, 'station', `station ${code}`, async () =>
      toBoard(await request('/gb-nr/location', { code }))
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
    return answer(res, 'train', `train ${identity} ${departureDate}`, async () =>
      toService(await request('/gb-nr/service', { identity, departureDate }))
    );
  });

  return app;
};

module.exports = { createApp };
