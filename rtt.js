// Client for the next-generation Realtime Trains API.
// Docs: https://realtimetrains.github.io/api-specification/
const axios = require('axios');

const RENEW_EARLY_MS = 60 * 1000;

const createClient = ({ token, baseURL = 'https://data.rtt.io' }) => {
  const http = axios.create({ baseURL, timeout: 20000 });
  const send = (path, params, bearer) =>
    http.get(path, { params, headers: { Authorization: `Bearer ${bearer}` } });

  let access = null; // { token, expires }
  let pending = null;

  // RTT issues either a refresh token, which has to be swapped for a
  // short-lived access token, or a long-life access token used as it is.
  const requestAccess = async () => {
    try {
      const { data } = await send('/api/get_access_token', {}, token);
      if (data?.token) {
        const expires = Date.parse(data.validUntil) - RENEW_EARLY_MS;
        return { token: data.token, expires: expires || 0 };
      }
    } catch (error) {
      const status = error.response?.status;
      if (!status || status === 429 || status >= 500) throw error;
    }
    return { token, expires: Infinity };
  };

  const getAccess = async () => {
    if (access && Date.now() < access.expires) return access.token;
    pending = pending || requestAccess().finally(() => (pending = null));
    access = await pending;
    return access.token;
  };

  return async (path, params) => {
    const bearer = await getAccess();
    try {
      return (await send(path, params, bearer)).data;
    } catch (error) {
      // The access token may have been withdrawn early. Try once with a new one.
      if (error.response?.status !== 401 || bearer === token) throw error;
      access = null;
      return (await send(path, params, await getAccess())).data;
    }
  };
};

module.exports = { createClient };
