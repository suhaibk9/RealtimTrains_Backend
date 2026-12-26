const assert = require('node:assert');
const http = require('node:http');
const { after, beforeEach, test } = require('node:test');
const { createApp } = require('./app');
const { toBoard, toUkTime } = require('./translate');

// Stand-in for data.rtt.io, using the shapes in the published specification.
const place = (description, code) => ({
  location: { namespace: 'gb-nr', description, shortCodes: [code] },
});
const at = (time) => `2026-12-26T${time}:00Z`;
const train = (identity, temporalData, extra = {}) => ({
  temporalData: {
    scheduledCallType: 'ADVERTISED_OPEN',
    displayAs: 'CALL',
    ...temporalData,
  },
  locationMetadata: { platform: { planned: '1', actual: '2' } },
  scheduleMetadata: {
    identity,
    departureDate: '2026-12-26',
    operator: { code: 'VT', name: 'Avanti West Coast' },
    trainReportingIdentity: '1A01',
    inPassengerService: true,
    ...extra,
  },
  origin: [place('London Euston', 'EUS')],
  destination: [place('Glasgow Central', 'GLC')],
});
const BOARD = {
  query: { location: place('London Euston', 'EUS').location },
  services: [
    train('LATE', {
      departure: { scheduleAdvertised: at('10:00'), realtimeForecast: at('10:07') },
      status: 'AT_PLATFORM',
    }),
    train('CANCELLED', {
      departure: { scheduleAdvertised: at('10:10'), isCancelled: true },
      displayAs: 'CANCELLED',
    }),
    train('CUTSHORT', {
      arrival: { scheduleAdvertised: at('10:11') },
      departure: { scheduleAdvertised: at('10:12'), isCancelled: true },
      displayAs: 'TERMINATES',
    }),
    train('ARRIVES', { arrival: { scheduleAdvertised: at('10:15') } }),
    train('GONE', {
      departure: { scheduleAdvertised: at('09:58'), realtimeActual: at('09:59') },
    }),
    train('PASSES', {
      pass: { realtimeForecast: at('10:20') },
      scheduledCallType: null,
      displayAs: 'PASS',
    }),
    train(
      'EMPTY',
      { departure: { scheduleAdvertised: at('10:25') } },
      { inPassengerService: false }
    ),
  ],
};
const SERVICE = {
  service: {
    ...train('LATE', {}),
    locations: [
      {
        ...place('London Euston', 'EUS'),
        temporalData: {
          departure: { scheduleAdvertised: at('10:00'), realtimeActual: at('10:07') },
          scheduledCallType: 'ADVERTISED_OPEN',
          displayAs: 'CALL',
        },
        locationMetadata: { platform: { planned: '1' } },
      },
      {
        ...place('Camden Junction', 'CMD'),
        temporalData: { pass: {}, scheduledCallType: null, displayAs: 'PASS' },
      },
      {
        ...place('Preston', 'PRE'),
        temporalData: {
          arrival: { scheduleAdvertised: at('12:00'), realtimeForecast: at('12:04') },
          departure: { scheduleAdvertised: at('12:02'), isCancelled: true },
          scheduledCallType: 'ADVERTISED_OPEN',
          displayAs: 'TERMINATES',
          status: 'APPROACHING',
        },
      },
      {
        ...place('Glasgow Central', 'GLC'),
        temporalData: {
          arrival: { scheduleAdvertised: at('14:30'), isCancelled: true },
          scheduledCallType: 'ADVERTISED_OPEN',
          displayAs: 'CANCELLED',
        },
      },
    ],
  },
};

let calls;
let mode;
let issued;
let laterCalls;
const rtt = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const bearer = req.headers.authorization;
  const send = (status, body, headers) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(body && JSON.stringify(body));
  };
  calls.push(url.pathname + url.search);
  if (url.pathname === '/api/get_access_token') {
    if (bearer !== 'Bearer refresh') return send(401, { error: 'no' });
    issued += 1;
    return send(200, {
      token: `short${issued}`,
      validUntil: new Date(Date.now() + 3600000).toISOString(),
    });
  }
  const valid = mode === 'withdrawn' ? ['Bearer short2'] : ['Bearer short1', 'Bearer long'];
  if (!valid.includes(bearer)) return send(401, { error: 'no' });
  if (mode === 'busy') return send(429, { error: 'slow down' }, { 'retry-after': '30' });
  if (mode === 'empty') return send(204);
  if (mode === 'later') {
    const ahead = url.searchParams.get('timeFrom');
    laterCalls += ahead ? 1 : 0;
    return laterCalls === 2 && ahead
      ? send(200, {
          services: [
            train('TOMORROW', {
              departure: { scheduleAdvertised: '2026-12-27T07:30:00Z' },
            }),
          ],
        })
      : send(204);
  }
  if (mode === 'nolookahead') {
    return url.searchParams.get('timeFrom') ? send(403, {}) : send(204);
  }
  if (url.pathname === '/gb-nr/location') return send(200, BOARD);
  if (url.searchParams.get('identity') === 'LATE') return send(200, SERVICE);
  return send(404, {});
});

const servers = [];
const listen = (server) =>
  new Promise((resolve) => {
    const running = server.listen(0, '127.0.0.1', () =>
      resolve(`http://127.0.0.1:${running.address().port}`)
    );
    servers.push(running);
  });
const rttUrl = listen(rtt);
const start = async (token) => listen(createApp({ token, baseURL: await rttUrl }));

beforeEach(() => {
  calls = [];
  mode = '';
  issued = 0;
  laterCalls = 0;
});
after(() => servers.forEach((server) => { server.closeAllConnections(); server.close(); }));

test('converts times to UK time in winter, summer and without a zone', () => {
  assert.equal(toUkTime('2026-12-26T09:05:00Z'), '0905');
  assert.equal(toUkTime('2026-07-01T09:05:00Z'), '1005');
  assert.equal(toUkTime('2026-07-01T09:05:00+01:00'), '0905');
  assert.equal(toUkTime('2026-07-01T09:05:00'), '0905');
  assert.equal(toUkTime('2026-12-26T00:03:00Z'), '0003');
  assert.equal(toUkTime(undefined), undefined);
});

test('lists departures only, with cancellations and live times', async () => {
  const response = await fetch(`${await start('refresh')}/search/eus`);
  const { location, services, fetchedAt } = await response.json();
  assert.equal(location.crs, 'EUS');
  assert.ok(Date.parse(fetchedAt));
  assert.deepEqual(services.map((s) => s.serviceUid), ['LATE', 'CANCELLED', 'CUTSHORT']);
  const [late, cancelled, cutShort] = services;
  assert.equal(late.runDate, '2026-12-26');
  assert.equal(late.atocName, 'Avanti West Coast');
  assert.equal(late.locationDetail.gbttBookedDeparture, '1000');
  assert.equal(late.locationDetail.realtimeDeparture, '1007');
  assert.equal(late.locationDetail.platform, '2');
  assert.equal(late.locationDetail.serviceLocation, 'AT_PLAT');
  assert.deepEqual(late.locationDetail.destination, [{ description: 'Glasgow Central' }]);
  assert.equal(cancelled.locationDetail.displayAs, 'CANCELLED_CALL');
  assert.equal(cutShort.locationDetail.displayAs, 'CANCELLED_CALL');
  assert.equal(cutShort.locationDetail.gbttBookedDeparture, '1012');
});

test('lists the public stops of a train', async () => {
  const response = await fetch(`${await start('long')}/service/LATE/2026/12/26`);
  const { locations, trainIdentity } = await response.json();
  assert.equal(trainIdentity, '1A01');
  assert.deepEqual(locations.map((l) => l.crs), ['EUS', 'PRE', 'GLC']);
  assert.equal(locations[0].realtimeDepartureActual, true);
  assert.equal(locations[1].realtimeArrival, '1204');
  assert.equal(locations[1].gbttBookedDeparture, undefined);
  assert.equal(locations[1].serviceLocation, 'APPR_STAT');
  assert.equal(locations[2].displayAs, 'CANCELLED_CALL');
  assert.equal(locations[2].gbttBookedArrival, '1430');
  assert.ok(calls.includes('/gb-nr/service?identity=LATE&departureDate=2026-12-26'));
});

test('shares answers between visitors and reuses the access token', async () => {
  const url = await start('refresh');
  await Promise.all([fetch(`${url}/search/EUS`), fetch(`${url}/search/EUS`)]);
  await fetch(`${url}/search/EUS`);
  await fetch(`${url}/search/MAN`);
  assert.deepEqual(calls, [
    '/api/get_access_token',
    '/gb-nr/location?code=EUS',
    '/gb-nr/location?code=MAN',
  ]);
});

test('looks a station up at most once a minute, even for fresh requests', async (t) => {
  const url = await start('long');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const lookups = () => calls.filter((call) => call.startsWith('/gb-nr')).length;
  const open = async (query = '') => (await fetch(`${url}/search/EUS${query}`)).json();
  await open();
  await open('?fresh=1');
  assert.equal(lookups(), 1);
  t.mock.timers.tick(60 * 1000);
  await open();
  assert.equal(lookups(), 1);
  await Promise.all([open('?fresh=1'), open('?fresh=1')]);
  await open('?fresh=1');
  assert.equal(lookups(), 2);
});

test('gets a new access token if the old one is withdrawn', async () => {
  mode = 'withdrawn';
  assert.equal((await fetch(`${await start('refresh')}/search/EUS`)).status, 200);
});

test('handles empty stations, limits, unknown trains and bad input', async () => {
  const url = await start('long');
  mode = 'empty';
  assert.deepEqual((await (await fetch(`${url}/search/AAA`)).json()).services, []);
  mode = 'busy';
  const busy = await fetch(`${url}/search/BBB`);
  assert.equal(busy.status, 503);
  assert.equal(busy.headers.get('retry-after'), '30');
  mode = '';
  assert.equal((await fetch(`${url}/search/BBB`)).status, 200);
  assert.equal((await fetch(`${url}/service/NOPE/2026/12/26`)).status, 404);
  const before = calls.length;
  assert.equal((await fetch(`${url}/search/TOOLONG`)).status, 400);
  assert.equal((await fetch(`${url}/service/A/2026/x/26`)).status, 400);
  assert.equal(calls.length, before);
});

test('says so when the token is missing or wrong', async () => {
  assert.equal((await fetch(`${await start(undefined)}/search/EUS`)).status, 503);
  assert.equal((await fetch(`${await start('wrong')}/search/EUS`)).status, 502);
});

test('looks ahead when nothing leaves within the hour', async () => {
  mode = 'later';
  const board = await (await fetch(`${await start('long')}/search/WAT`)).json();
  assert.equal(board.later, true);
  assert.equal(board.services[0].serviceUid, 'TOMORROW');
  assert.equal(board.services[0].locationDetail.departureDate, '2026-12-27');
  // The token, the next hour, then two windows further ahead.
  assert.equal(calls.length, 4);
});

test('still answers if looking ahead is not allowed', async () => {
  mode = 'nolookahead';
  const response = await fetch(`${await start('long')}/search/WAT`);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).services, []);
});

test('copes with missing fields', () => {
  assert.deepEqual(toBoard(undefined).services, []);
  assert.deepEqual(toBoard({ services: [{}] }).services, []);
});
